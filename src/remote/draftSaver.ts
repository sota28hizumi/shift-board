// 下書きをサーバーへ自動保存する．入力が止まってから送り，つながらないときは送り直す．
export type SaveStatus = 'saved' | 'saving' | 'offline' | 'conflict' | 'login';
type Send = (json: string, rev: number, keepalive?: boolean) => Promise<{ rev: number }>;

export class DraftSaver {
  private send: Send;
  private onStatus: (s: SaveStatus) => void;
  private rev: number;
  private done: string | null;          // サーバーにある内容
  private want: string | null = null;   // まだ送っていない内容
  private timer: ReturnType<typeof setTimeout> | undefined;
  private busy = false;
  private stopped = false;
  private wait: number;
  private retry: number;

  constructor(send: Send, onStatus: (s: SaveStatus) => void, rev: number, json: string | null, wait = 600, retry = 5000) {
    this.send = send; this.onStatus = onStatus; this.rev = rev; this.done = json; this.wait = wait; this.retry = retry;
  }
  get unsaved() { return this.want !== null || this.busy; }

  push(json: string) {
    if (this.stopped) return;
    if (json === this.done && !this.busy) { this.want = null; clearTimeout(this.timer); this.onStatus('saved'); return; }
    this.want = json;
    this.onStatus('saving');
    this.later(this.wait);
  }
  private later(ms: number) { clearTimeout(this.timer); this.timer = setTimeout(() => { void this.flush(); }, ms); }

  /** たまっている内容をすぐ送る */
  async flush(keepalive = false): Promise<void> {
    if (this.busy || this.stopped || this.want === null) return;
    clearTimeout(this.timer);
    const json = this.want;
    this.want = null; this.busy = true;
    try {
      this.rev = (await this.send(json, this.rev, keepalive)).rev;
      this.done = json; this.busy = false;
      if (this.want === null || this.want === json) { this.want = null; this.onStatus('saved'); } else this.later(0);
    } catch (e) {
      this.busy = false;
      const code = (e as { code?: string }).code;
      // 別の端末の内容を消さないよう，食い違ったら保存を止めて本人に読み直してもらう
      if (code === 'conflict' || code === 'login') { this.stopped = true; this.want = json; this.onStatus(code); return; }
      this.want ??= json;
      this.onStatus('offline');
      this.later(this.retry);
    }
  }
  stop() { this.stopped = true; clearTimeout(this.timer); }
}
