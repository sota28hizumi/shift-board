// API と画面の配信．権限の確認はすべてここで行う（画面側の出し分けには頼らない）．
//   public  … ログイン前でも呼べる
//   any     … ログイン済みなら誰でも
//   staff   … バイト本人のデータだけ．対象は必ずログイン中の ID で，URL や本文からは受け取らない
//   manager … 社員だけ
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import type { DB } from './db.ts';
import { tx } from './db.ts';
import {
  LIMIT, PIN_RULE, SESSION_MS, clearAttempts, endAllSessions, endSession, hashPin, memberOf, pinOk, randomPin,
  returnAttempt, startSession, takeAttempt, verifyDummy, verifyPin, type Member,
} from './auth.ts';
import { HttpError, SECURITY_HEADERS, cookie, readJson, sendJson } from './http.ts';
import { cleanNeeds, cleanRanges, cleanRequest, parsePeriodId, sameRanges, type DayRanges, type Needs, type Range, type Request } from '../src/core/roster.ts';
import { periodDays } from '../src/core/period.ts';
import { deserialize, serialize } from '../src/core/schema.ts';

export interface AppOptions {
  db: DB;
  files?: Map<string, { type: string; body: Buffer }>;
  now?: () => number;
  secureCookie?: boolean;
}

const COOKIE = 'shift_session';
type Access = 'public' | 'any' | 'staff' | 'manager';
interface Ctx { req: IncomingMessage; res: ServerResponse; me: Member; args: string[]; body: Record<string, unknown>; now: number }
type Handler = (c: Ctx) => unknown | Promise<unknown>;

const bad = (message: string) => new HttpError(400, 'bad_request', message);
const publicMember = (m: Member) => ({ id: m.id, name: m.name, role: m.role, mustChange: !!m.must_change });

// 数字を必須にするのは，"constructor" のようなオブジェクトの組み込み名を ID にさせないため（ID をキーに使っている）
const cleanId = (v: unknown) => {
  if (typeof v !== 'string' || !/^(?=.*\d)[A-Za-z0-9][A-Za-z0-9_-]{1,15}$/.test(v)) {
    throw bad('ID は半角の英数字2〜16文字で，数字を1つ以上入れてください（例：101，S01）．');
  }
  return v;
};
const cleanName = (v: unknown) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || s.length > 30) throw bad('名前は1〜30文字で入れてください．');
  return s;
};
const cleanPeriod = (id: string) => {
  const p = parsePeriodId(id);
  if (!p) throw new HttpError(404, 'not_found', 'その半月は見つかりません．');
  return p;
};

export function createApp(opt: AppOptions): RequestListener {
  const { db } = opt;
  const clock = opt.now ?? Date.now;

  const setCookie = (res: ServerResponse, token: string, maxAge: number) =>
    res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}` + (opt.secureCookie ? '; Secure' : ''));
  const login = (c: Ctx, id: string) => setCookie(c.res, startSession(db, id, c.now), SESSION_MS / 1000);

  const hasMembers = () => !!db.prepare('SELECT 1 FROM members LIMIT 1').get();
  const getPeriod = (id: string) =>
    db.prepare('SELECT id, deadline, published_at FROM periods WHERE id = ?').get(id) as
      { id: string; deadline: number; published_at: number | null } | undefined;
  const needPeriod = (id: string) => {
    cleanPeriod(id);
    const p = getPeriod(id);
    if (!p) throw new HttpError(409, 'not_open', 'この半月の受付はまだ始まっていません．');
    return p;
  };
  const needMember = (id: string) => {
    const m = db.prepare('SELECT id, name, role, must_change, active FROM members WHERE id = ?').get(id) as Member | undefined;
    if (!m) throw new HttpError(404, 'not_found', 'そのメンバーは見つかりません．');
    return m;
  };
  const parse = <T>(row: unknown, fallback: T): T => (row ? JSON.parse((row as { json: string }).json) as T : fallback);

  /** 組んでいる途中のシフトを人ごとにまとめる */
  const assignmentsOf = (pid: string) => {
    const out: Record<string, DayRanges> = {};
    for (const r of db.prepare('SELECT member_id, day, json FROM assignments WHERE period_id = ?').all(pid) as
      { member_id: string; day: string; json: string }[]) (out[r.member_id] ??= {})[r.day] = JSON.parse(r.json);
    return out;
  };
  const publishedOf = (pid: string) => {
    const out: Record<string, DayRanges> = {};
    for (const r of db.prepare('SELECT member_id, json FROM published WHERE period_id = ?').all(pid) as
      { member_id: string; json: string }[]) out[r.member_id] = JSON.parse(r.json);
    return out;
  };
  const putAssignment = (pid: string, mid: string, day: string, ranges: Range[]) => {
    // 空の行も残す．「外した日」と「まだ触っていない日」を区別し，まとめて入れるときに外した日を復活させない
    db.prepare(`INSERT INTO assignments VALUES (?, ?, ?, ?)
      ON CONFLICT(period_id, member_id, day) DO UPDATE SET json = excluded.json`).run(pid, mid, day, JSON.stringify(ranges));
  };

  /** 最初の社員は，サーバーを動かしている PC の画面からだけ作れる */
  const fromThisPc = (req: IncomingMessage) => {
    const ip = req.socket.remoteAddress ?? '';
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    return !req.headers['x-forwarded-for'] && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)
      && ['localhost', '127.0.0.1', '[::1]'].includes(host);
  };

  const allNeeds = (): Needs => Object.fromEntries(
    (db.prepare('SELECT dow, json FROM needs').all() as { dow: number; json: string }[]).map(r => [r.dow, JSON.parse(r.json)]));

  const board = (pid: string) => {
    const p = getPeriod(pid);
    const requests: Record<string, Request & { submittedAt: number }> = {};
    for (const r of db.prepare('SELECT member_id, json, submitted_at FROM requests WHERE period_id = ?').all(pid) as
      { member_id: string; json: string; submitted_at: number }[]) {
      requests[r.member_id] = { ...JSON.parse(r.json), submittedAt: r.submitted_at };
    }
    const assignments = assignmentsOf(pid), published = publishedOf(pid);
    const ids = new Set([...Object.keys(assignments), ...Object.keys(published)]);
    const members = (db.prepare(`SELECT id, name, active FROM members WHERE role = 'staff' ORDER BY id`).all() as
      { id: string; name: string; active: number }[])
      .filter(m => m.active || requests[m.id] || ids.has(m.id))      // 辞めた人も，その半月に記録があれば出す
      .map(m => ({ id: m.id, name: m.name, active: !!m.active }));
    return {
      periodId: pid, deadline: p?.deadline ?? null, publishedAt: p?.published_at ?? null,
      changed: !!p?.published_at && [...ids].some(id => !sameRanges(assignments[id] ?? {}, published[id] ?? {})),
      members, requests, assignments, needs: allNeeds(),
    };
  };

  const routes: [string, RegExp, Access, Handler][] = [
    /* ── ログイン ── */
    ['GET', /^\/api\/session$/, 'public', c => ({
      member: c.me ? publicMember(c.me) : null,
      setup: !hasMembers() ? (fromThisPc(c.req) ? 'here' : 'elsewhere') : null,
    })],
    ['POST', /^\/api\/setup$/, 'public', async c => {
      if (!fromThisPc(c.req)) throw new HttpError(403, 'forbidden', '最初の設定は，サーバーを動かしている PC で行ってください．');
      const id = cleanId(c.body.id), name = cleanName(c.body.name);
      if (!pinOk(c.body.pin)) throw bad(PIN_RULE);
      const hash = await hashPin(c.body.pin);
      tx(db, () => {
        if (hasMembers()) throw new HttpError(409, 'exists', '最初の設定は済んでいます．');
        db.prepare(`INSERT INTO members VALUES (?, ?, 'manager', ?, 0, 1, ?)`).run(id, name, hash, c.now);
      });
      login(c, id);
      return { member: publicMember(needMember(id)) };
    }],
    ['POST', /^\/api\/login$/, 'public', async c => {
      const id = String(c.body.id ?? '').trim().slice(0, 32), pin = String(c.body.pin ?? '').slice(0, 64);
      const idKey = 'id:' + id.toLowerCase(), ipKey = 'ip:' + (c.req.socket.remoteAddress ?? '');
      if (!takeAttempt(db, ipKey, LIMIT.ip, c.now) || !takeAttempt(db, idKey, LIMIT.id, c.now)) {
        throw new HttpError(429, 'locked', '続けて間違えたため，しばらくログインできません．15分ほど待つか，社員に暗証番号の再発行を頼んでください．');
      }
      const m = db.prepare('SELECT id, pin_hash FROM members WHERE id = ? AND active = 1').get(id) as
        { id: string; pin_hash: string } | undefined;
      const ok = m ? await verifyPin(pin, m.pin_hash) : await verifyDummy(pin);
      // ID があるかどうかは伝えない
      if (!m || !ok) throw new HttpError(401, 'bad_login', 'ID か暗証番号が違います．');
      clearAttempts(db, idKey); returnAttempt(db, ipKey);
      login(c, m.id);
      return { member: publicMember(needMember(m.id)) };
    }],
    ['POST', /^\/api\/logout$/, 'public', c => {
      const t = cookie(c.req, COOKIE);
      if (t) endSession(db, t);
      setCookie(c.res, '', 0);
      return {};
    }],
    ['POST', /^\/api\/pin$/, 'any', async c => {
      const key = 'pin:' + c.me.id;
      if (!takeAttempt(db, key, LIMIT.id, c.now)) throw new HttpError(429, 'locked', '続けて間違えました．15分ほど待ってからやり直してください．');
      const row = db.prepare('SELECT pin_hash FROM members WHERE id = ?').get(c.me.id) as { pin_hash: string };
      const current = String(c.body.current ?? '').slice(0, 64);
      if (!await verifyPin(current, row.pin_hash)) throw new HttpError(400, 'bad_pin', '今の暗証番号が違います．');
      if (!pinOk(c.body.next)) throw bad(PIN_RULE);
      if (c.body.next === current) throw bad('今と違う暗証番号にしてください．');
      const hash = await hashPin(c.body.next);
      tx(db, () => {
        db.prepare('UPDATE members SET pin_hash = ?, must_change = 0 WHERE id = ?').run(hash, c.me.id);
        endAllSessions(db, c.me.id);      // ほかの端末は入り直してもらう
        clearAttempts(db, key);
      });
      login(c, c.me.id);
      return { member: publicMember(needMember(c.me.id)) };
    }],

    /* ── バイト側．触れるのは c.me.id のデータだけ ── */
    ['GET', /^\/api\/me\/draft$/, 'staff', c => {
      const r = db.prepare('SELECT json, rev FROM drafts WHERE member_id = ?').get(c.me.id) as { json: string; rev: number } | undefined;
      return { json: r?.json ?? null, rev: r?.rev ?? 0 };
    }],
    ['PUT', /^\/api\/me\/draft$/, 'staff', c => {
      let json: string;
      try { json = serialize(deserialize(String(c.body.json))); } catch { throw bad('保存する内容を読めませんでした．'); }
      return tx(db, () => {
        const old = db.prepare('SELECT json, rev FROM drafts WHERE member_id = ?').get(c.me.id) as { json: string; rev: number } | undefined;
        const cur = old?.rev ?? 0;
        // 保存できたのに返事が届かず，同じ内容が送り直されたとき
        if (old?.json === json) return { rev: cur };
        // 別の端末で先に保存されていたら上書きしない
        if (c.body.rev !== cur) throw new HttpError(409, 'conflict', '別の端末で入力が更新されています．');
        db.prepare(`INSERT INTO drafts VALUES (?, ?, ?)
          ON CONFLICT(member_id) DO UPDATE SET json = excluded.json, rev = excluded.rev`).run(c.me.id, json, cur + 1);
        return { rev: cur + 1 };
      });
    }],
    ['GET', /^\/api\/me\/periods$/, 'staff', c => ({
      open: (db.prepare(`SELECT p.id, p.deadline, r.submitted_at FROM periods p
        LEFT JOIN requests r ON r.period_id = p.id AND r.member_id = ? WHERE p.deadline > ? ORDER BY p.id`)
        .all(c.me.id, c.now) as { id: string; deadline: number; submitted_at: number | null }[])
        .map(r => ({ id: r.id, deadline: r.deadline, submitted: r.submitted_at !== null })),
    })],
    ['GET', /^\/api\/me\/periods\/([^/]+)$/, 'staff', c => {
      const pid = c.args[0];
      cleanPeriod(pid);
      const p = getPeriod(pid);
      const r = db.prepare('SELECT json, submitted_at FROM requests WHERE period_id = ? AND member_id = ?').get(pid, c.me.id) as
        { json: string; submitted_at: number } | undefined;
      const pub = p?.published_at
        ? db.prepare('SELECT json FROM published WHERE period_id = ? AND member_id = ?').get(pid, c.me.id) : undefined;
      return {
        periodId: pid, deadline: p?.deadline ?? null, open: !!p && c.now < p.deadline,
        request: r ? { ...JSON.parse(r.json), submittedAt: r.submitted_at } : null,
        confirmed: p?.published_at ? { shifts: parse<DayRanges>(pub, {}), publishedAt: p.published_at } : null,
      };
    }],
    ['PUT', /^\/api\/me\/periods\/([^/]+)\/request$/, 'staff', c => {
      const pid = c.args[0];
      const p = needPeriod(pid);
      if (c.now >= p.deadline) throw new HttpError(409, 'closed', '締切を過ぎているので提出できません．変更は社員に伝えてください．');
      const q = cleanRequest(cleanPeriod(pid), c.body);
      if (!q) throw bad('提出する内容を読めませんでした．');
      db.prepare(`INSERT INTO requests VALUES (?, ?, ?, ?)
        ON CONFLICT(period_id, member_id) DO UPDATE SET json = excluded.json, submitted_at = excluded.submitted_at`)
        .run(pid, c.me.id, JSON.stringify(q), c.now);
      return { submittedAt: c.now };
    }],

    /* ── 社員側 ── */
    ['GET', /^\/api\/members$/, 'manager', () => ({
      members: (db.prepare('SELECT id, name, role, must_change, active FROM members ORDER BY role, id').all() as unknown as Member[])
        .map(m => ({ ...publicMember(m), active: !!m.active })),
    })],
    ['POST', /^\/api\/members$/, 'manager', async c => {
      const id = cleanId(c.body.id), name = cleanName(c.body.name);
      const role = c.body.role === 'manager' ? 'manager' : 'staff';
      const pin = randomPin(), hash = await hashPin(pin);
      tx(db, () => {
        // 大文字と小文字だけが違う ID は紛らわしいので作らせない
        if (db.prepare('SELECT 1 FROM members WHERE lower(id) = lower(?)').get(id)) throw new HttpError(409, 'exists', 'その ID はもう使われています．');
        db.prepare('INSERT INTO members VALUES (?, ?, ?, ?, 1, 1, ?)').run(id, name, role, hash, c.now);
      });
      return { id, pin };      // 仮の暗証番号．返すのはこの1回だけ
    }],
    ['PATCH', /^\/api\/members\/([^/]+)$/, 'manager', c => {
      const m = needMember(c.args[0]);
      if (c.body.name !== undefined) db.prepare('UPDATE members SET name = ? WHERE id = ?').run(cleanName(c.body.name), m.id);
      if (typeof c.body.active === 'boolean') {
        if (!c.body.active && m.id === c.me.id) throw bad('自分自身は停止できません．');
        tx(db, () => {
          db.prepare('UPDATE members SET active = ? WHERE id = ?').run(c.body.active ? 1 : 0, m.id);
          if (!c.body.active) endAllSessions(db, m.id);
        });
      }
      return {};
    }],
    ['POST', /^\/api\/members\/([^/]+)\/reset-pin$/, 'manager', async c => {
      const m = needMember(c.args[0]);
      if (m.id === c.me.id) throw bad('自分の暗証番号は「暗証番号を変える」から変えてください．');
      const pin = randomPin(), hash = await hashPin(pin);
      tx(db, () => {
        db.prepare('UPDATE members SET pin_hash = ?, must_change = 1 WHERE id = ?').run(hash, m.id);
        endAllSessions(db, m.id);
        clearAttempts(db, 'id:' + m.id.toLowerCase());
      });
      return { id: m.id, pin };
    }],
    ['GET', /^\/api\/needs$/, 'manager', () => ({ needs: allNeeds() })],
    // 送られてきた曜日だけを置き換える
    ['PUT', /^\/api\/needs$/, 'manager', c => {
      const n = cleanNeeds(c.body.needs);
      if (!n) throw bad('必要人数を読めませんでした．0〜99の数字で入れてください．');
      const put = db.prepare('INSERT INTO needs VALUES (?, ?) ON CONFLICT(dow) DO UPDATE SET json = excluded.json');
      tx(db, () => { for (const k of Object.keys(n)) put.run(+k, JSON.stringify(n[k])); });
      return { needs: allNeeds() };
    }],
    ['GET', /^\/api\/periods\/([^/]+)$/, 'manager', c => { cleanPeriod(c.args[0]); return board(c.args[0]); }],
    ['PUT', /^\/api\/periods\/([^/]+)$/, 'manager', c => {
      cleanPeriod(c.args[0]);
      const d = c.body.deadline;
      if (!Number.isSafeInteger(d) || (d as number) < 0) throw bad('締切の日時を入れてください．');
      db.prepare(`INSERT INTO periods VALUES (?, ?, NULL)
        ON CONFLICT(id) DO UPDATE SET deadline = excluded.deadline`).run(c.args[0], d as number);
      return board(c.args[0]);
    }],
    ['PUT', /^\/api\/periods\/([^/]+)\/assignments\/([^/]+)\/([^/]+)$/, 'manager', c => {
      const [pid, mid, day] = c.args;
      needPeriod(pid);
      if (needMember(mid).role !== 'staff') throw bad('シフトを入れられるのはバイトのメンバーだけです．');
      if (!periodDays(cleanPeriod(pid)).some(d => d.key === day)) throw bad('この半月にない日付です．');
      const r = cleanRanges(c.body.ranges);
      if (!r) throw bad('時間帯を読めませんでした．');
      putAssignment(pid, mid, day, r);
      return { ranges: r };
    }],
    // まだ触っていない日に，提出された希望をそのまま入れる
    ['POST', /^\/api\/periods\/([^/]+)\/fill$/, 'manager', c => {
      const pid = c.args[0];
      needPeriod(pid);
      tx(db, () => {
        const has = assignmentsOf(pid);
        for (const r of db.prepare(`SELECT r.member_id, r.json FROM requests r JOIN members m ON m.id = r.member_id
          WHERE r.period_id = ? AND m.active = 1`).all(pid) as { member_id: string; json: string }[]) {
          const q = JSON.parse(r.json) as Request;
          for (const day of Object.keys(q.shifts)) if (!has[r.member_id]?.[day]) putAssignment(pid, r.member_id, day, q.shifts[day]);
        }
      });
      return board(pid);
    }],
    ['POST', /^\/api\/periods\/([^/]+)\/publish$/, 'manager', c => {
      const pid = c.args[0];
      needPeriod(pid);
      tx(db, () => {
        db.prepare('DELETE FROM published WHERE period_id = ?').run(pid);
        const all = assignmentsOf(pid);
        for (const mid of Object.keys(all)) {
          const work = Object.fromEntries(Object.entries(all[mid]).filter(([, r]) => r.length));
          db.prepare('INSERT INTO published VALUES (?, ?, ?)').run(pid, mid, JSON.stringify(work));
        }
        db.prepare('UPDATE periods SET published_at = ? WHERE id = ?').run(c.now, pid);
      });
      return board(pid);
    }],
    ['DELETE', /^\/api\/periods\/([^/]+)\/publish$/, 'manager', c => {
      const pid = c.args[0];
      needPeriod(pid);
      tx(db, () => {
        db.prepare('DELETE FROM published WHERE period_id = ?').run(pid);
        db.prepare('UPDATE periods SET published_at = NULL WHERE id = ?').run(pid);
      });
      return board(pid);
    }],
  ];

  async function api(req: IncomingMessage, res: ServerResponse, path: string) {
    const now = clock();
    const hit = routes.map(r => ({ r, m: r[0] === req.method ? r[1].exec(path) : null })).find(x => x.m);
    if (!hit) throw new HttpError(404, 'not_found', '見つかりません．');
    const [, , access, handler] = hit.r;

    if (req.method !== 'GET') {
      // 別のサイトから勝手に操作されないようにする（SameSite=Strict の Cookie と二重に守る）
      const origin = req.headers.origin;
      if (origin && URL.parse(origin)?.host !== req.headers.host) throw new HttpError(403, 'bad_origin', '別のサイトからは操作できません．');
    }

    const me = memberOf(db, cookie(req, COOKIE), now);
    if (access !== 'public') {
      // 同じブラウザの別のタブで人が入れ替わっていたら，前の人の画面からの操作は受け付けない
      const as = req.headers['x-member'];
      if (me && as !== undefined && as !== me.id) throw new HttpError(401, 'login', '別の ID でログインし直されています．');
      if (!me) throw new HttpError(401, 'login', 'ログインしてください．');
      if (me.must_change && path !== '/api/pin') throw new HttpError(403, 'must_change', '先に暗証番号を変えてください．');
      if (access !== 'any' && me.role !== access) throw new HttpError(403, 'forbidden', 'この操作はできません．');
    }
    const body = req.method === 'GET' || req.method === 'DELETE' ? {} : await readJson(req);
    const args = hit.m!.slice(1).map(s => { try { return decodeURIComponent(s); } catch { throw bad('URL を読めませんでした．'); } });
    sendJson(res, 200, await handler({ req, res, me: me as Member, args, body, now }));
  }

  return async (req, res) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    const path = (req.url ?? '/').split('?')[0];
    try {
      if (path.startsWith('/api/')) return await api(req, res, path);
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method', '使えない操作です．');
      const f = opt.files?.get(path);
      if (!f) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('見つかりません'); return; }
      res.writeHead(200, {
        'Content-Type': f.type,
        'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      res.end(req.method === 'HEAD' ? undefined : f.body);
    } catch (e) {
      if (res.headersSent) { res.end(); return; }
      if (e instanceof HttpError) sendJson(res, e.status, { code: e.code, message: e.message });
      else { console.error(e); sendJson(res, 500, { code: 'server', message: 'サーバーで問題が起きました．' }); }
    }
  };
}
