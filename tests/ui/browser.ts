// 画面のテスト用．本番と同じ部品を1つにまとめ，jsdom（ブラウザの代わり）で本物のサーバーにつないで動かす．
// レイアウトや見た目は確かめられない．それは tests/e2e.py（Playwright）や実機で見る．
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { createApp } from '../../server/app.ts';
import { openDb } from '../../server/db.ts';
import { DEMO_PIN, seedDemo } from '../../server/demo.ts';
import { SERVER_MARK } from '../../server/http.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
let code: Promise<string> | undefined;
const bundle = () => (code ??= build({
  root, configFile: false, logLevel: 'error', plugins: [react()],
  build: { write: false, minify: false, rollupOptions: { input: root + '/src/main.tsx', output: { format: 'iife' } } },
}).then(r => {
  const out = (Array.isArray(r) ? r[0] : r) as { output: { type: string; code?: string }[] };
  return out.output.find(o => o.type === 'chunk')!.code!;
}));

export async function startDemo() {
  const db = openDb(':memory:');
  const clock = { skew: 0 };
  await seedDemo(db, Date.now());
  const server = createServer(createApp({ db, now: () => Date.now() + clock.skew }));
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  return { db, base, clock, stop: () => { server.closeAllConnections(); server.close(); db.close(); } };
}

/** 1人分のブラウザ．base を渡さなければ GitHub Pages 版と同じ（サーバーなし）で開く */
export async function open(base?: string, storage: Record<string, string> = {}) {
  const errors: string[] = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(String(e))); vc.on('error', (...a) => errors.push(a.join(' ')));
  const dom = new JSDOM(`<!doctype html><html lang="ja"><head>${base ? SERVER_MARK : ''}</head><body><div id="root"></div></body></html>`,
    { url: 'http://localhost:8787/', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window as any;
  Object.entries(storage).forEach(([k, v]) => w.localStorage.setItem(k, v));
  let cookie = '', online = true;
  const calls: string[] = [];
  w.fetch = async (path: string, init: RequestInit = {}) => {
    calls.push((init.method ?? 'GET') + ' ' + path);
    if (!online) throw new TypeError('offline');
    const r = await fetch(base + path, { method: init.method, body: init.body, headers: { ...(init.headers as object), ...(cookie ? { Cookie: cookie } : {}) } });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return r;
  };
  w.PointerEvent ??= class extends w.MouseEvent {
    pointerId: number; pointerType: string;
    constructor(type: string, o: any) { super(type, o); this.pointerId = o.pointerId; this.pointerType = o.pointerType; }
  };
  w.Element.prototype.setPointerCapture = () => {};
  // 時間軸は 1px = 1分とみなす（6:30 が左端）
  w.Element.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1020, height: 40, right: 1020, bottom: 40, x: 0, y: 0 });
  w.eval(await bundle());

  const doc: Document = w.document;
  const visible = (sel: string) => [...doc.querySelectorAll<HTMLElement>(sel)];
  const text = () => (doc.body.textContent ?? '').replace(/\s+/g, ' ');
  const until = async (what: string, ok: () => unknown) => {
    for (let i = 0; i < 300; i++) { if (ok()) return; await new Promise(r => setTimeout(r, 20)); }
    throw new Error('待っても出ない：' + what + '\n' + text().slice(0, 600));
  };
  const see = (s: string) => until(s, () => text().includes(s));
  const button = (name: string, within: ParentNode = doc) =>
    [...within.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim() === name);
  const click = async (name: string, within: ParentNode = doc) => {
    await until('ボタン「' + name + '」', () => button(name, within) && !button(name, within)!.disabled);
    button(name, within)!.click();
  };
  const input = (label: string) => {
    const l = visible('label').find(x => x.querySelector('.field__label')?.textContent === label);
    return (l?.querySelector('input,select,textarea') ?? doc.querySelector(`[aria-label="${label}"]`)) as HTMLInputElement;
  };
  const fill = (label: string, value: string) => {
    const el = input(label);
    if (!el) throw new Error('入力欄がない：' + label);
    const proto = el.tagName === 'SELECT' ? w.HTMLSelectElement : el.tagName === 'TEXTAREA' ? w.HTMLTextAreaElement : w.HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new w.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  };
  /** 時間軸の上を from 分から to 分までなぞる */
  const drag = async (track: Element, from: number, to: number, target: Element = track) => {
    const ev = (type: string, el: Element, m: number) => el.dispatchEvent(new w.PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', button: 0, clientX: m - 390 }));
    ev('pointerdown', target, from + 1); ev('pointermove', track, (from + to) / 2); ev('pointermove', track, to - 1); ev('pointerup', track, to - 1);
    await new Promise(r => setTimeout(r, 20));
  };
  const login = async (id: string, pin = DEMO_PIN) => {
    await see('店から渡された ID'); fill('ID', id); fill('暗証番号', pin); await click('ログイン');
  };
  return { w, doc, errors, calls, all: visible, text, until, see, click, button, input, fill, drag, login,
    set online(v: boolean) { online = v; }, close: () => dom.window.close() };
}
