// 별도 임시 PostgreSQL에서만 실행한다. 운영 DB에는 연결하지 않는다.
import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import postgres from 'postgres'
import { saveHaggadah, saveNewYearCard } from '../api/_lib/db.js'

let bin = process.env.PG_BIN
if (!bin) {
  try { bin = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim() } catch { /* 로컬 PostgreSQL 선택 사항 */ }
}
const available = !!bin && fs.existsSync(path.join(bin, 'initdb'))
const skip = available ? false : '로컬 PostgreSQL이 필요합니다 (PG_BIN 설정)'
let directory
let sql
let running = false
before(async () => {
  if (!available) return
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'haggadah-newyear-pg-'))
  const server = net.createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  execFileSync(path.join(bin, 'initdb'), ['-D', directory, '-A', 'trust', '-U', 'postgres', '--no-locale', '-E', 'UTF8'], { stdio: 'pipe' })
  execFileSync(path.join(bin, 'pg_ctl'), ['-D', directory, '-l', path.join(directory, 'server.log'), '-o', `-p ${port} -h 127.0.0.1 -k ${directory}`, '-w', 'start'], { stdio: 'pipe' })
  running = true
  // 운영과 같이 prepare: false 로 접속한다.
  sql = postgres({ host: '127.0.0.1', port, username: 'postgres', database: 'postgres', ssl: false, max: 4, prepare: false })
  await sql.unsafe(`create table "HarupingUser" (
    id text primary key, nickname text, state jsonb not null default '{}'::jsonb,
    haggadah jsonb not null default '{}'::jsonb, "updatedAt" timestamptz not null default now())`)
})
after(async () => {
  if (sql) await sql.end()
  if (running) execFileSync(path.join(bin, 'pg_ctl'), ['-D', directory, '-m', 'immediate', '-w', 'stop'], { stdio: 'pipe' })
  if (directory) fs.rmSync(directory, { recursive: true, force: true })
})
const read = async (id) => (await sql`select state, haggadah from "HarupingUser" where id = ${id}`)[0]
const counts = (n) => ({ counts: { '2027-01-01': n }, total: n, achievedDays: 0, bestStreak: 0 })

test('the first card of a year is kept and other data is untouched', { skip }, async () => {
  await sql`insert into "HarupingUser" (id, state, haggadah) values ('a', ${sql.json({ xpTotal: 7 })}, ${sql.json(counts(3))})`
  await sql`insert into "HarupingUser" (id) values ('other')`
  assert.deepEqual(await saveNewYearCard('a', 2027, 'psa-23-1', null, sql), { 2027: 'psa-23-1' })
  assert.deepEqual(await saveNewYearCard('a', 2027, 'mat-6-33', null, sql), { 2027: 'psa-23-1' })
  assert.deepEqual(await saveNewYearCard('a', 2028, 'mat-6-33', null, sql), { 2027: 'psa-23-1', 2028: 'mat-6-33' })
  assert.deepEqual(await read('a'), { state: { xpTotal: 7 },
    haggadah: { ...counts(3), newYearCards: { 2027: 'psa-23-1', 2028: 'mat-6-33' } } })
  assert.deepEqual((await read('other')).haggadah, {})
  assert.equal(await saveNewYearCard('missing', 2027, 'psa-23-1', null, sql), null)
})

test('saving recitations keeps the card, and adds nothing when there is none', { skip }, async () => {
  await sql`insert into "HarupingUser" (id) values ('b')`
  await saveHaggadah('b', counts(1), sql)
  assert.deepEqual((await read('b')).haggadah, counts(1))
  await saveNewYearCard('b', 2027, 'psa-23-1', null, sql)
  await saveHaggadah('b', counts(5), sql)
  assert.deepEqual((await read('b')).haggadah, { ...counts(5), newYearCards: { 2027: 'psa-23-1' } })
})

test('simultaneous draws from two devices end with one card; parallel count saves do not lose it', { skip }, async () => {
  await sql`insert into "HarupingUser" (id) values ('c')`
  const results = await Promise.all([
    saveNewYearCard('c', 2027, 'psa-23-1', null, sql), saveHaggadah('c', counts(9), sql),
    saveNewYearCard('c', 2027, 'mat-6-33', null, sql), saveHaggadah('c', counts(9), sql),
  ])
  assert.deepEqual(results[0], results[2])
  assert.deepEqual((await read('c')).haggadah, { ...counts(9), newYearCards: results[0] })
})

test('a redraw replaces only the card it was drawn against', { skip }, async () => {
  await sql`insert into "HarupingUser" (id, haggadah) values ('d', ${sql.json(counts(2))})`
  assert.deepEqual(await saveNewYearCard('d', 2027, 'psa-23-1', 'mat-6-33', sql), { 2027: 'psa-23-1' })
  await saveNewYearCard('d', 2028, 'mat-6-33', null, sql)
  assert.deepEqual(await saveNewYearCard('d', 2027, 'mat-6-33', 'psa-23-1', sql), { 2027: 'mat-6-33', 2028: 'mat-6-33' })
  // 이미 바뀐 카드를 기준으로 한 요청은 반영하지 않는다.
  assert.deepEqual(await saveNewYearCard('d', 2027, 'psa-23-1', 'psa-23-1', sql), { 2027: 'mat-6-33', 2028: 'mat-6-33' })
  assert.deepEqual((await read('d')).haggadah, { ...counts(2), newYearCards: { 2027: 'mat-6-33', 2028: 'mat-6-33' } })
})
