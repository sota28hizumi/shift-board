// サーバー版の API 呼び出し．
import type { DayRanges, Range, Request } from '../core/roster.ts';

export interface Me { id: string; name: string; role: 'staff' | 'manager'; mustChange: boolean }
export interface OpenPeriod { id: string; deadline: number; submitted: boolean }
export interface MyPeriod {
  periodId: string;
  deadline: number | null;       // null は受付前
  open: boolean;
  request: (Request & { submittedAt: number }) | null;
  confirmed: { shifts: DayRanges; publishedAt: number } | null;
}

export class ApiError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

async function call<T>(method: string, path: string, body?: unknown, keepalive = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api' + path, {
      method, keepalive, credentials: 'same-origin',
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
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
};

/** サーバーが index.html に付ける印．GitHub Pages 版には無い */
export const hasServer = () => !!document.querySelector('meta[name="shift-board-server"]');
export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
export type { DayRanges, Range, Request };
