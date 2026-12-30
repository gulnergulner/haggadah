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
import { haggadahXp } from '../src/journey.js'
import { GIFT_XP, REDRAW_COST } from '../src/newyear-state.js'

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
  const save = async (year, card) => (await saveNewYearCard('a', year, card, false, sql)).cards
  assert.deepEqual(await save(2027, 'psa-23-1'), { 2027: ['psa-23-1'] })
  assert.deepEqual(await save(2027, 'mat-6-33'), { 2027: ['psa-23-1'] })
  assert.deepEqual(await save(2028, 'mat-6-33'), { 2027: ['psa-23-1'], 2028: ['mat-6-33'] })
  assert.deepEqual(await read('a'), { state: { xpTotal: 7 },
    haggadah: { ...counts(3), newYearCards: { 2027: ['psa-23-1'], 2028: ['mat-6-33'] } } })
  assert.deepEqual((await read('other')).haggadah, {})
  assert.equal(await saveNewYearCard('missing', 2027, 'psa-23-1', false, sql), null)
})

test('saving recitations keeps the cards, and adds nothing when there are none', { skip }, async () => {
  await sql`insert into "HarupingUser" (id) values ('b')`
  await saveHaggadah('b', counts(1), sql)
  assert.deepEqual((await read('b')).haggadah, counts(1))
  await saveNewYearCard('b', 2027, 'psa-23-1', false, sql)
  await saveHaggadah('b', counts(5), sql)
  assert.deepEqual((await read('b')).haggadah, { ...counts(5), newYearCards: { 2027: ['psa-23-1'] } })
})

test('simultaneous first draws end with one card; parallel count saves do not lose it', { skip }, async () => {
  await sql`insert into "HarupingUser" (id) values ('c')`
  const results = await Promise.all([
    saveNewYearCard('c', 2027, 'psa-23-1', false, sql), saveHaggadah('c', counts(9), sql),
    saveNewYearCard('c', 2027, 'mat-6-33', false, sql), saveHaggadah('c', counts(9), sql),
  ])
  assert.deepEqual(results[0], results[2])
  assert.equal(results[0].cards[2027].length, 1)
  assert.deepEqual((await read('c')).haggadah, { ...counts(9), newYearCards: results[0].cards })
})

test('a redraw spends XP, adds a card, and leaves the total XP alone', { skip }, async () => {
  const stats = { ...counts(30), achievedDays: 1 }
  await sql`insert into "HarupingUser" (id, state, haggadah) values ('d', ${sql.json({ xpTotal: 20, other: 1 })}, ${sql.json(stats)})`
  assert.equal(haggadahXp(stats) + 20 + GIFT_XP, 250)
  const save = (card, redraw = true) => saveNewYearCard('d', 2027, card, redraw, sql)
  assert.deepEqual(await save('psa-23-1', false), { cards: { 2027: ['psa-23-1'] }, pointsSpent: 0 })
  const two = { cards: { 2027: ['psa-23-1', 'mat-6-33'] }, pointsSpent: REDRAW_COST }
  assert.deepEqual(await save('mat-6-33'), two)
  // 응답을 받지 못해 같은 요청을 다시 보내도 두 번 쓰지 않는다.
  assert.deepEqual(await save('mat-6-33'), two)
  assert.deepEqual(await save('psa-1-3', false), two)
  await saveHaggadah('d', stats, sql) // 읊조림 저장이 쓴 XP를 지우지 않는다.
  const three = { cards: { 2027: ['psa-23-1', 'mat-6-33', 'isa-41-10'] }, pointsSpent: 2 * REDRAW_COST }
  assert.deepEqual(await save('isa-41-10'), three)
  assert.deepEqual(await save('psa-1-3'), three) // 남은 50 XP로는 더 뽑을 수 없다.
  assert.deepEqual(await read('d'), { state: { xpTotal: 20, other: 1 },
    haggadah: { ...stats, newYearCards: three.cards, pointsSpent: three.pointsSpent } })
})

test('the gift alone covers one redraw, even for simultaneous requests and the old one-card format', { skip }, async () => {
  await sql`insert into "HarupingUser" (id, haggadah) values ('e', ${sql.json({ ...counts(0), newYearCards: { 2026: 'psa-1-3', 2027: 'psa-23-1' } })})`
  await Promise.all(['mat-6-33', 'isa-41-10', 'psa-1-3'].map((card) => saveNewYearCard('e', 2027, card, true, sql)))
  const { haggadah } = await read('e')
  assert.equal(haggadah.pointsSpent, REDRAW_COST)
  assert.equal(haggadah.newYearCards[2027].length, 2)
  assert.equal(haggadah.newYearCards[2027][0], 'psa-23-1')
  assert.equal(haggadah.newYearCards[2026], 'psa-1-3')
})

test('missing or malformed numbers count as zero, leaving only the gift', { skip }, async () => {
  await sql`insert into "HarupingUser" (id, state, haggadah) values
    ('f', ${sql.json({ xpTotal: '999' })}, ${sql.json({ total: null, newYearCards: { 2027: ['psa-23-1'] } })})`
  const once = { cards: { 2027: ['psa-23-1', 'mat-6-33'] }, pointsSpent: GIFT_XP }
  assert.deepEqual(await saveNewYearCard('f', 2027, 'mat-6-33', true, sql), once)
  assert.deepEqual(await saveNewYearCard('f', 2027, 'isa-41-10', true, sql), once)
  // 다음 해 카드를 뽑아도 선물은 다시 생기지 않는다.
  await saveNewYearCard('f', 2028, 'psa-23-1', false, sql)
  assert.deepEqual((await saveNewYearCard('f', 2028, 'isa-41-10', true, sql)).cards[2028], ['psa-23-1'])
})
