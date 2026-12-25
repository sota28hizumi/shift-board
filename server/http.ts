// HTTP まわりの小さな部品（JSON の読み書き・Cookie・静的ファイル）．
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';

export class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

const MAX_BODY = 256 * 1024;

export async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) {
    throw new HttpError(415, 'bad_type', 'JSON で送ってください．');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, 'too_large', '送られた内容が大きすぎます．');
    chunks.push(c as Buffer);
  }
  let v: unknown;
  try { v = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'bad_json', 'JSON を読めませんでした．'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, 'bad_json', 'JSON を読めませんでした．');
  return v as Record<string, unknown>;
}

export function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

export function cookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

export const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'self'", "img-src 'self' data:", "font-src https://fonts.gstatic.com",
    "style-src 'self' https://fonts.googleapis.com",
    "connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com",   // Service Worker がフォントを取りにいく
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};

/** 画面側に「サーバーあり」と知らせる印．GitHub Pages 版にはこの印がないので，今までどおり端末だけで動く */
export const SERVER_MARK = '<meta name="shift-board-server" content="1">';

/** dist の中身を起動時に読み込む．要求されたパスでファイルを探さないので，外のファイルは返しようがない */
export function loadStatic(dir: string): Map<string, { type: string; body: Buffer }> {
  const files = new Map<string, { type: string; body: Buffer }>();
  const walk = (rel: string) => {
    for (const f of readdirSync(join(dir, rel))) {
      const r = rel ? rel + '/' + f : f;
      if (statSync(join(dir, r)).isDirectory()) { walk(r); continue; }
      let body = readFileSync(join(dir, r));
      if (r === 'index.html') body = Buffer.from(body.toString('utf8').replace('<head>', '<head>\n' + SERVER_MARK));
      files.set('/' + r, { type: TYPES[extname(r)] ?? 'application/octet-stream', body });
    }
  };
  walk('');
  const index = files.get('/index.html');
  if (index) files.set('/', index);
  return files;
}
