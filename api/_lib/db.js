// dailyword(manna) Supabase PostgreSQL 공유 접속 — 하루핑과 같은 DB/롤 사용.
// 테이블 public."HarupingUser": id(카카오 id) PK, nickname, state(하루핑), haggadah(하가다)
// - transaction pooler(6543, pgbouncer) → prepare: false 필수
import postgres from 'postgres'
import { GIFT_XP, REDRAW_COST } from '../../src/newyear-state.js'

let sqlClient = null

export function getSql() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL이 설정되지 않았습니다.')
  if (!sqlClient) {
    sqlClient = postgres(process.env.DATABASE_URL, {
      prepare: false,
      max: 1,
      ssl: 'require',
    })
  }
  return sqlClient
}

/** 신규 유저만 닉네임을 심는다 — 기존 유저의 (직접 바꾼) 닉네임은 보존 */
export async function upsertUser(id, nickname) {
  const sql = getSql()
  await sql`
    INSERT INTO "HarupingUser" (id, nickname)
    VALUES (${id}, ${nickname})
    ON CONFLICT (id) DO UPDATE
    SET nickname = COALESCE("HarupingUser".nickname, EXCLUDED.nickname),
        "updatedAt" = now()
  `
}

export async function updateNickname(id, nickname) {
  const sql = getSql()
  await sql`
    UPDATE "HarupingUser"
    SET nickname = ${nickname}, "updatedAt" = now()
    WHERE id = ${id}
  `
}

export async function getUser(id) {
  const sql = getSql()
  const rows = await sql`
    SELECT nickname, state, haggadah FROM "HarupingUser" WHERE id = ${id} LIMIT 1
  `
  return rows[0] ?? null
}

/** 읊조림 기록을 통째로 바꾸되, 같은 컬럼에 보관한 신년 말씀카드와 쓴 XP는 남긴다. */
export async function saveHaggadah(id, data, sql = getSql()) {
  await sql`
    UPDATE "HarupingUser"
    SET haggadah = ${sql.json(data)}::jsonb
          || jsonb_strip_nulls(jsonb_build_object(
            'newYearCards', haggadah->'newYearCards', 'pointsSpent', haggadah->'pointsSpent')),
        "updatedAt" = now()
    WHERE id = ${id}
  `
}

/**
 * 신년 말씀카드를 보관하고 { cards: { 연도: [카드 id, …] }, pointsSpent }를 돌려준다.
 * - 그해의 카드가 없으면 첫 카드로 보관한다.
 * - 다시 뽑기(redraw)이고 아직 없는 카드이며 XP가 충분하면 REDRAW_COST를 쓰고 카드를 더한다.
 * - 그 밖에는 아무것도 바꾸지 않는다. 같은 요청을 다시 보내도 두 번 쓰이지 않는다.
 * 사용할 수 있는 XP = 하가다 XP(journey.js의 haggadahXp와 같은 식) + 하루핑 XP + 첫 뽑기 선물 − 쓴 XP. 누적 XP 자체는 줄이지 않는다.
 * 확인과 차감이 한 문장이라 동시에 요청해도 가진 XP보다 많이 쓰이지 않는다.
 */
export async function saveNewYearCard(id, year, card, redraw = false, sql = getSql()) {
  const num = (value) => sql`(CASE WHEN jsonb_typeof(${value}) = 'number' THEN (${value})::text::numeric ELSE 0 END)`
  const spent = num(sql`haggadah->'pointsSpent'`)
  const points = sql`(${num(sql`haggadah->'total'`)} + ${num(sql`haggadah->'achievedDays'`)} * 100
    + ${num(sql`state->'xpTotal'`)} + ${GIFT_XP}::int - ${spent})` // 다시 뽑는 사람은 보관한 카드가 있으므로 선물을 받은 상태다.
  const saved = sql`haggadah->'newYearCards'->${String(year)}::text`
  // 한 해에 한 장만 두던 형식("psa-23-1")은 목록으로 읽는다.
  const list = sql`(CASE jsonb_typeof(${saved}) WHEN 'array' THEN ${saved} WHEN 'string' THEN jsonb_build_array(${saved}) ELSE '[]'::jsonb END)`
  const added = sql`jsonb_build_object('newYearCards', COALESCE(haggadah->'newYearCards', '{}'::jsonb)
    || jsonb_build_object(${String(year)}::text, ${list} || to_jsonb(${card}::text)))`
  const rows = await sql`
    UPDATE "HarupingUser"
    SET haggadah = CASE
          WHEN ${list} = '[]'::jsonb THEN haggadah || ${added}
          WHEN ${redraw}::boolean AND NOT ${list} @> to_jsonb(${card}::text) AND ${points} >= ${REDRAW_COST}::int
            THEN haggadah || ${added} || jsonb_build_object('pointsSpent', ${spent} + ${REDRAW_COST}::int)
          ELSE haggadah END,
        "updatedAt" = now()
    WHERE id = ${id}
    RETURNING haggadah->'newYearCards' AS cards, ${spent} AS spent
  `
  return rows[0] ? { cards: rows[0].cards, pointsSpent: Number(rows[0].spent) } : null
}

/** 누적 읊조림 상위 50명과 로그인 사용자의 순위. 원본 ID/개인 기록은 반환하지 않는다. */
export async function getLeaderboard(uid = null) {
  const sql = getSql()
  const rows = await sql`
    WITH records AS (
      SELECT id, COALESCE(NULLIF(nickname, ''), '이름 없는 성도') AS nickname,
        CASE WHEN jsonb_typeof(haggadah->'total') = 'number'
          AND (haggadah->>'total') ~ '^[0-9]{1,16}$'
          THEN (haggadah->>'total')::numeric ELSE 0 END AS total
      FROM "HarupingUser"
    ), ranked AS (
      SELECT nickname, total, id,
        RANK() OVER (ORDER BY total DESC) AS rank,
        ROW_NUMBER() OVER (ORDER BY total DESC, nickname, id) AS position,
        COUNT(*) OVER () AS participants
      FROM records WHERE total > 0
    )
    SELECT nickname, total, rank, position, participants,
      COALESCE(id = ${uid}, false) AS "isMe"
    FROM ranked WHERE position <= 50 OR id = ${uid}
    ORDER BY position
  `
  const entry = (row) => ({
    rank: Number(row.rank), nickname: row.nickname,
    total: Number(row.total), isMe: row.isMe,
  })
  return {
    entries: rows.filter((row) => Number(row.position) <= 50).map(entry),
    myEntry: rows.find((row) => row.isMe) ? entry(rows.find((row) => row.isMe)) : null,
    participants: Number(rows[0]?.participants ?? 0),
  }
}

/**
 * 날짜별 함께한 사람 수(1회 이상)와 100회 완주자 수, 그리고 기간 전체의 고유 참여 인원.
 * 누가 참여했는지는 반환하지 않는다.
 */
export async function getTogether(from, to) {
  const sql = getSql()
  const rows = await sql`
    WITH daily AS (
      SELECT u.id, d.key AS day,
        CASE WHEN d.value ~ '^[0-9]{1,9}$' THEN d.value::int ELSE 0 END AS n
      FROM "HarupingUser" u
      CROSS JOIN LATERAL jsonb_each_text(
        CASE WHEN jsonb_typeof(u.haggadah->'counts') = 'object'
          THEN u.haggadah->'counts' ELSE '{}'::jsonb END
      ) AS d(key, value)
      WHERE d.key BETWEEN ${from} AND ${to}
    )
    SELECT day, COUNT(DISTINCT id) AS participants,
      COUNT(DISTINCT id) FILTER (WHERE n >= 100) AS completed
    FROM daily WHERE n >= 1
    GROUP BY GROUPING SETS ((day), ())
  `
  const days = {}
  let participants = 0
  for (const row of rows) {
    if (row.day === null) participants = Number(row.participants)
    else days[row.day] = { participants: Number(row.participants), completed: Number(row.completed) }
  }
  return { days, participants }
}
