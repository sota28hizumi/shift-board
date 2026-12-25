// 下書きをサーバーへ自動保存する．入力が止まってから送り，つながらないときは送り直す．
export type SaveStatus = 'saved' | 'saving' | 'offline' | 'conflict' | 'login';
type Send = (json: string, rev: number, keepalive?: boolean) => Promise<{ rev: number }>;

export class DraftSaver {
  private send: Send;
  private onStatus: (s: SaveStatus) => void;
  private rev: number;
  private done: string;                 // サーバーにある内容
  private want: string | null = null;   // まだ送っていない内容
  private again: string | null = null;  // 送ったが返事がなかった内容（届いているかもしれない）
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  private stopped = false;
  private wait: number;
  private retry: number;

  constructor(send: Send, onStatus: (s: SaveStatus) => void, rev: number, json: string, wait = 600, retry = 5000) {
    this.send = send; this.onStatus = onStatus; this.rev = rev; this.done = json; this.wait = wait; this.retry = retry;
  }
  get unsaved() { return this.want !== null || this.again !== null || this.running !== null; }
  get revision() { return this.rev; }

  push(json: string) {
    if (this.stopped) return;
    if (json === this.done && !this.running && this.again === null) {
      this.want = null; clearTimeout(this.timer); this.onStatus('saved'); return;
    }
    this.want = json;
    this.onStatus('saving');
    this.later(this.wait);
  }
  private later(ms: number) { clearTimeout(this.timer); this.timer = setTimeout(() => { void this.flush(); }, ms); }

  /** たまっている内容をすぐ送る．全部保存できたら true */
  async flush(keepalive = false): Promise<boolean> {
    while (!this.stopped && this.unsaved) {
      if (this.running) { await this.running; continue; }
      const before = this.again;
      this.running = this.once(keepalive);
      await this.running;
      if (this.again !== null && (before === null || before === this.again)) return false;   // つながらない．続きは送り直しに任せる
    }
    return !this.stopped;
  }

  private async once(keepalive: boolean) {
    clearTimeout(this.timer);
    // 返事がなかった分は，同じ内容のまま先に送り直す．サーバーは同じ内容なら受け取り済みとして扱う
    const json = this.again ?? this.want!;
    if (this.again === null) this.want = null;
    this.again = null;
    try {
      this.rev = (await this.send(json, this.rev, keepalive)).rev;
      this.done = json;
      if (this.want === json) this.want = null;
      if (this.want === null) this.onStatus('saved');
    } catch (e) {
      this.again = json;
      const code = (e as { code?: string }).code;
      // 別の端末の内容を消さないよう，食い違ったら保存を止めて本人に読み直してもらう
      if (code === 'conflict' || code === 'login') { this.stopped = true; this.onStatus(code); }
      else if (!this.stopped) { this.onStatus('offline'); this.later(this.retry); }
    } finally { this.running = null; }
  }

  /** もう送らない．別の人がログインしたあとに，前の人の下書きを送らないために必ず呼ぶ */
  stop() { this.stopped = true; clearTimeout(this.timer); }
}
