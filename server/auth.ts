// 暗証番号・ログイン状態・試行回数の制限．
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import type { DB } from './db.ts';

const N = 32768, R = 8, P = 1, KEYLEN = 32;

const derive = (pin: string, salt: Buffer, n: number, r: number, p: number, len: number) =>
  new Promise<Buffer>((ok, ng) =>
    scrypt(pin, salt, len, { N: n, r, p, maxmem: 128 * 1024 * 1024 }, (e, k) => (e ? ng(e) : ok(k))));

export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(pin, salt, N, R, P, KEYLEN);
  return ['scrypt', N, R, P, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPin(pin: string, stored: string): Promise<boolean> {
  const [kind, n, r, p, salt, key] = stored.split('$');
  if (kind !== 'scrypt') return false;
  const want = Buffer.from(key, 'base64');
  const got = await derive(pin, Buffer.from(salt, 'base64'), +n, +r, +p, want.length);
  return timingSafeEqual(got, want);
}

/** 存在しない ID でも同じだけ時間をかけるための照合相手 */
const dummy = hashPin(randomBytes(12).toString('hex'));
export const verifyDummy = async (pin: string) => { await verifyPin(pin, await dummy); return false; };

export const PIN_RULE = '暗証番号は6〜12桁の数字にしてください．同じ数字だけ，連番は使えません．';
export function pinOk(pin: unknown): pin is string {
  if (typeof pin !== 'string' || !/^\d{6,12}$/.test(pin)) return false;
  if (/^(\d)\1+$/.test(pin)) return false;
  return !'01234567890123456789'.includes(pin) && !'98765432109876543210'.includes(pin);
}
export function randomPin(): string {
  for (;;) {
    const pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
    if (pinOk(pin)) return pin;
  }
}

/* ── ログイン状態．Cookie には乱数だけを入れ，DB にはそのハッシュを置く ── */
export const SESSION_MS = 14 * 24 * 60 * 60 * 1000;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function startSession(db: DB, memberId: string, now: number): string {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
  const token = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(sha(token), memberId, now + SESSION_MS);
  return token;
}
export const endSession = (db: DB, token: string) =>
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
export const endAllSessions = (db: DB, memberId: string) =>
  db.prepare('DELETE FROM sessions WHERE member_id = ?').run(memberId);

export interface Member { id: string; name: string; role: 'staff' | 'manager'; must_change: number; active: number }

export function memberOf(db: DB, token: string | undefined, now: number): Member | null {
  if (!token) return null;
  return (db.prepare(`SELECT m.id, m.name, m.role, m.must_change, m.active
    FROM sessions s JOIN members m ON m.id = s.member_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND m.active = 1`).get(sha(token), now) as Member | undefined) ?? null;
}

/* ── 試行回数の制限．照合の前に数えるので，同時に大量に送っても抜けられない ── */
export const WINDOW_MS = 15 * 60 * 1000;
export const LIMIT = { id: 5, ip: 40 };

/** 試してよければ数を1つ増やして true．上限を超えていれば false */
export function takeAttempt(db: DB, key: string, limit: number, now: number): boolean {
  db.prepare('DELETE FROM login_attempts WHERE since <= ?').run(now - WINDOW_MS);
  const row = db.prepare(`INSERT INTO login_attempts VALUES (?, 1, ?)
    ON CONFLICT(key) DO UPDATE SET fails = fails + 1 RETURNING fails`).get(key, now) as { fails: number };
  return row.fails <= limit;
}
export const clearAttempts = (db: DB, key: string) =>
  db.prepare('DELETE FROM login_attempts WHERE key = ?').run(key);
export const returnAttempt = (db: DB, key: string) =>
  db.prepare('UPDATE login_attempts SET fails = fails - 1 WHERE key = ?').run(key);
