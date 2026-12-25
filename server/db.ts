// 保存先（SQLite）．Node に入っている node:sqlite を使うので，追加のライブラリはいらない．
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type DB = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS members (
  id          TEXT PRIMARY KEY,                       -- ログインに使う ID．あとから変えない
  name        TEXT NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('staff', 'manager')),
  pin_hash    TEXT NOT NULL,
  must_change INTEGER NOT NULL DEFAULT 1,             -- 仮の暗証番号のまま
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  member_id   TEXT NOT NULL REFERENCES members(id),
  expires_at  INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS login_attempts (
  key         TEXT PRIMARY KEY,                       -- "id:101" / "ip:192.168.0.5"
  fails       INTEGER NOT NULL,
  since       INTEGER NOT NULL
) STRICT;
-- 本人だけの下書き（目標・給料設定・固定予定を含む）．社員側の API からは読めない
CREATE TABLE IF NOT EXISTS drafts (
  member_id   TEXT PRIMARY KEY REFERENCES members(id),
  json        TEXT NOT NULL,
  rev         INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS periods (
  id           TEXT PRIMARY KEY,                      -- "2027-01-H2"
  deadline     INTEGER NOT NULL,                      -- 締切（この時刻を過ぎたら受け付けない）
  published_at INTEGER
) STRICT;
CREATE TABLE IF NOT EXISTS requests (
  period_id    TEXT NOT NULL REFERENCES periods(id),
  member_id    TEXT NOT NULL REFERENCES members(id),
  json         TEXT NOT NULL,                         -- {shifts, offDays}
  submitted_at INTEGER NOT NULL,
  PRIMARY KEY (period_id, member_id)
) STRICT;
-- 社員が組んでいる途中のシフト
CREATE TABLE IF NOT EXISTS assignments (
  period_id    TEXT NOT NULL REFERENCES periods(id),
  member_id    TEXT NOT NULL REFERENCES members(id),
  day          TEXT NOT NULL,
  json         TEXT NOT NULL,                         -- [[開始, 終了], ...]
  PRIMARY KEY (period_id, member_id, day)
) STRICT;
-- 公開した時点の写し．バイトに見せるのはこちらだけ
CREATE TABLE IF NOT EXISTS published (
  period_id    TEXT NOT NULL REFERENCES periods(id),
  member_id    TEXT NOT NULL REFERENCES members(id),
  json         TEXT NOT NULL,                         -- {日付: [[開始, 終了], ...]}
  PRIMARY KEY (period_id, member_id)
) STRICT;
-- 曜日ごとの必要人数（30分ごと）．社員だけが見る
CREATE TABLE IF NOT EXISTS needs (
  dow          INTEGER PRIMARY KEY CHECK (dow BETWEEN 0 AND 6),   -- 0=日 〜 6=土
  json         TEXT NOT NULL                          -- [人数, ...] 6:30 から30分ごとに34個
) STRICT;
`;

export function openDb(path: string): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  db.exec(SCHEMA);
  return db;
}

/** まとめて書く．途中で失敗したら全部なかったことにする */
export function tx<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}
