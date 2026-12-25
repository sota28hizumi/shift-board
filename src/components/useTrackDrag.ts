// 時間軸をなぞってバーを作る・端を引いて伸ばす操作．バイトの入力画面と社員の1日表で共通に使う．
// key は行を表す文字列（日付キーやメンバーの ID）．
import { useRef, useState, type PointerEvent } from 'react';
import type { Bar } from '../core/types';
import { SHOP, SLOTS } from '../core/constants';
import { clamp } from '../core/time';

type Mode = 'create' | 'rl' | 'rr' | 'tap';
interface Drag {
  key: string;
  mode: Mode;
  bar?: string;    // リサイズ中のバー
  a: number;       // 押した位置のスロット
  b: number;       // 現在のスロット
  pid: number;
  x0: number;
  moved: boolean;
}

function rangeOf(d: Drag, bars: Bar[]): [number, number] | null {
  const { open, step } = SHOP;
  if (d.mode === 'create') {
    const a = Math.min(d.a, d.b), b = Math.max(d.a, d.b);
    return [open + a * step, open + (b + 1) * step];
  }
  const bar = bars.find(x => x.id === d.bar);
  if (!bar) return null;
  if (d.mode === 'rl') {
    const es = (bar.end - open) / step;
    return [open + clamp(d.b, 0, es - 1) * step, bar.end];
  }
  const ss = (bar.start - open) / step;
  return [bar.start, open + (clamp(d.b, ss, SLOTS - 1) + 1) * step];
}

interface Options {
  barsOf: (key: string) => Bar[];
  locked: (key: string) => boolean;      // true の行はタップだけ受け付ける
  onTap: (key: string) => void;
  onCommit: (key: string, range: [number, number], replaceId?: string) => void;
}

export function useTrackDrag(o: Options) {
  const tracks = useRef<Record<string, HTMLDivElement | null>>({});
  const dragRef = useRef<Drag | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const put = (v: Drag | null) => { dragRef.current = v; setDrag(v); };

  const slotAt = (key: string, x: number) => {
    const el = tracks.current[key];
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    return clamp(Math.floor((x - r.left) / r.width * SLOTS), 0, SLOTS - 1);
  };

  const onDown = (e: PointerEvent<HTMLDivElement>, key: string) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const t = e.target as HTMLElement;
    const role = t.dataset.role;
    if (role === 'del') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const base = { key, pid: e.pointerId, x0: e.clientX, moved: false, a: 0, b: 0 };
    if (o.locked(key)) { put({ ...base, mode: 'tap' }); return; }
    const s = slotAt(key, e.clientX);
    if (role === 'hl' || role === 'hr') put({ ...base, mode: role === 'hl' ? 'rl' : 'rr', bar: t.dataset.bar, a: s, b: s });
    else if (role === 'bar') put({ ...base, mode: 'tap' });
    else put({ ...base, mode: 'create', a: s, b: s });
  };

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const dr = dragRef.current;
    if (!dr || dr.pid !== e.pointerId || dr.mode === 'tap') return;
    const s = slotAt(dr.key, e.clientX);
    const moved = dr.moved || Math.abs(e.clientX - dr.x0) > 5;
    if (s !== dr.b || moved !== dr.moved) put({ ...dr, b: s, moved });
  };

  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pid !== e.pointerId) return;
    put(null);
    if (!d.moved) { o.onTap(d.key); return; }
    const r = rangeOf(d, o.barsOf(d.key));
    if (r && r[1] > r[0]) o.onCommit(d.key, r, d.mode === 'create' ? undefined : d.bar);
  };

  return {
    /** 行のトラックに渡す属性 */
    trackProps: (key: string) => ({
      ref: (el: HTMLDivElement | null) => { tracks.current[key] = el; },
      onPointerDown: (e: PointerEvent<HTMLDivElement>) => onDown(e, key),
      onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: () => put(null),
    }),
    /** ドラッグ中の時間帯と，動かしているバーの id */
    previewOf: (key: string): { range: [number, number] | null; hide?: string } => {
      if (!drag || drag.key !== key || !drag.moved || drag.mode === 'tap') return { range: null };
      return { range: rangeOf(drag, o.barsOf(key)), hide: drag.bar };
    },
  };
}
