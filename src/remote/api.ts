// サーバー版の API 呼び出し．
import type { DayRanges, Needs, Range, Request } from '../core/roster.ts';

export interface Me { id: string; name: string; role: 'staff' | 'manager'; mustChange: boolean }
export interface OpenPeriod { id: string; deadline: number; submitted: boolean }
export interface MyPeriod {
  periodId: string;
  deadline: number | null;       // null は受付前
  open: boolean;
  request: (Request & { submittedAt: number }) | null;
  confirmed: { shifts: DayRanges; publishedAt: number } | null;
}

export interface Member extends Me { active: boolean }
export interface Board {
  periodId: string;
  deadline: number | null;
  publishedAt: number | null;
  changed: boolean;              // 公開したあとに組み直した
  members: { id: string; name: string; active: boolean }[];
  requests: Record<string, Request & { submittedAt: number }>;
  assignments: Record<string, DayRanges>;
  needs: Needs;                  // 曜日ごとの必要人数
}

export class ApiError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

/** この画面を開いている人．サーバーはログイン中の人と違えば断る */
let actingAs: string | null = null;
export const setActingAs = (id: string | null) => { actingAs = id; };

async function call<T>(method: string, path: string, body?: unknown, keepalive = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api' + path, {
      method, keepalive, credentials: 'same-origin',
      headers: { ...(actingAs ? { 'X-Member': actingAs } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch { throw new ApiError('offline', 'サーバーにつながりません。電波とサーバーの状態を確かめてください。'); }
  const data = await res.json().catch(() => null) as { code?: string; message?: string } | null;
  if (!res.ok || !data) throw new ApiError(data?.code ?? 'server', data?.message ?? 'サーバーで問題が起きました。');
  return data as T;
}

const enc = encodeURIComponent;
export const api = {
  session: () => call<{ member: Me | null; setup: 'here' | 'elsewhere' | null }>('GET', '/session'),
  setup: (id: string, name: string, pin: string) => call<{ member: Me }>('POST', '/setup', { id, name, pin }),
  login: (id: string, pin: string) => call<{ member: Me }>('POST', '/login', { id, pin }),
  logout: () => call('POST', '/logout', {}),
  changePin: (current: string, next: string) => call<{ member: Me }>('POST', '/pin', { current, next }),

  draft: () => call<{ json: string | null; rev: number }>('GET', '/me/draft'),
  saveDraft: (json: string, rev: number, keepalive?: boolean) => call<{ rev: number }>('PUT', '/me/draft', { json, rev }, keepalive),
  openPeriods: () => call<{ open: OpenPeriod[] }>('GET', '/me/periods'),
  myPeriod: (pid: string) => call<MyPeriod>('GET', '/me/periods/' + enc(pid)),
  submit: (pid: string, r: Request) => call<{ submittedAt: number }>('PUT', '/me/periods/' + enc(pid) + '/request', r),

  members: () => call<{ members: Member[] }>('GET', '/members'),
  addMember: (id: string, name: string, role: Me['role']) => call<{ id: string; pin: string }>('POST', '/members', { id, name, role }),
  editMember: (id: string, patch: { name?: string; active?: boolean }) => call('PATCH', '/members/' + enc(id), patch),
  resetPin: (id: string) => call<{ id: string; pin: string }>('POST', '/members/' + enc(id) + '/reset-pin', {}),
  needs: () => call<{ needs: Needs }>('GET', '/needs'),
  saveNeeds: (needs: Needs) => call<{ needs: Needs }>('PUT', '/needs', { needs }, true),
  board: (pid: string) => call<Board>('GET', '/periods/' + enc(pid)),
  setDeadline: (pid: string, deadline: number) => call<Board>('PUT', '/periods/' + enc(pid), { deadline }),
  assign: (pid: string, mid: string, day: string, ranges: Range[]) =>
    call('PUT', '/periods/' + enc(pid) + '/assignments/' + enc(mid) + '/' + enc(day), { ranges }),
  fill: (pid: string) => call<Board>('POST', '/periods/' + enc(pid) + '/fill', {}),
  publish: (pid: string) => call<Board>('POST', '/periods/' + enc(pid) + '/publish', {}),
  unpublish: (pid: string) => call<Board>('DELETE', '/periods/' + enc(pid) + '/publish'),
};

/** サーバーが index.html に付ける印．GitHub Pages 版には無い */
export const hasServer = () => !!document.querySelector('meta[name="shift-board-server"]');
export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
export type { DayRanges, Range, Request };
