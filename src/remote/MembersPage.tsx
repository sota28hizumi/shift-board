// メンバーと ID の管理．仮の暗証番号は作った直後に1回だけ出す（サーバーにも元の番号は残らない）．
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { copyText } from '../platform/clipboard';
import { ApiError, api, message, type Me, type Member } from './api';

/** 次に使えそうな番号（101，102…） */
function nextId(list: Member[]): string {
  const used = list.map(m => m.id).filter(id => /^\d+$/.test(id)).map(Number);
  return String(used.length ? Math.max(...used) + 1 : 101);
}

export function MembersPage({ me, onExpired }: { me: Me; onExpired: () => void }) {
  const [list, setList] = useState<Member[] | null>(null);
  const [err, setErr] = useState('');
  const [slip, setSlip] = useState<{ id: string; name: string; pin: string } | null>(null);
  const [id, setId] = useState(''), [name, setName] = useState(''), [role, setRole] = useState<Me['role']>('staff');
  const [ask, setAsk] = useState<{ id: string; what: 'pin' | 'stop' } | null>(null);
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null);
  const [copied, setCopied] = useState('');

  const fail = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.code === 'login') onExpired(); else setErr(message(e));
  }, [onExpired]);
  const load = useCallback(async () => {
    try { const { members } = await api.members(); setList(members); setId(v => v || nextId(members)); } catch (e) { fail(e); }
  }, [fail]);
  useEffect(() => { void load(); }, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setErr('');
    try { await fn(); setAsk(null); setRename(null); await load(); } catch (e) { fail(e); }
  };
  const add = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const made = await api.addMember(id.trim(), name, role);
      setSlip({ ...made, name: name.trim() }); setCopied(''); setId(''); setName('');
    });
  };
  if (!list) return <main><p role="status">{err || '読み込んでいます…'}</p></main>;

  return (
    <main className="mem">
      <form className="mem__add" onSubmit={add}>
        <h2 className="mem__title">メンバーを追加</h2>
        <label className="field"><span className="field__label">ID</span>
          <input className="input input--id" required maxLength={16} autoCapitalize="none" spellCheck={false} autoComplete="off" value={id} onChange={e => setId(e.target.value)} /></label>
        <label className="field"><span className="field__label">名前</span>
          <input className="input input--name" required maxLength={30} autoComplete="off" value={name} onChange={e => setName(e.target.value)} /></label>
        <label className="field"><span className="field__label">役割</span>
          <select className="select" value={role} onChange={e => setRole(e.target.value as Me['role'])}>
            <option value="staff">バイト</option><option value="manager">社員</option></select></label>
        <button type="submit" className="btn btn--fill">追加する</button>
      </form>
      {err && <p className="note is-warn" role="alert">{err}</p>}

      {slip && (
        <section className="slip" aria-label="本人に渡す内容">
          <div className="paper slip__paper">
            <p className="paper__title">{slip.name} さんのログイン</p>
            <dl className="slip__list"><dt>ID</dt><dd>{slip.id}</dd><dt>仮の暗証番号</dt><dd>{slip.pin}</dd></dl>
          </div>
          <p className="support">本人だけに渡してください。初めてのログインで，自分の番号に変えてもらいます。閉じると，この番号は二度と表示できません（再発行はできます）。</p>
          <div className="btn-row">
            <button type="button" className="btn" onClick={async () => {
              const ok = await copyText('シフト希望ボード\nID ' + slip.id + '\n仮の暗証番号 ' + slip.pin);
              setCopied(ok ? 'コピーしました。' : 'コピーできませんでした。書き写してください。');
            }}>渡す内容をコピー</button>
            <button type="button" className="btn btn--text" onClick={() => setSlip(null)}>渡したので閉じる</button>
            <span className="support" role="status">{copied}</span>
          </div>
        </section>
      )}

      <ul className="mem__list">
        {list.map(m => (
          <li key={m.id} className={'mem__row' + (m.active ? '' : ' is-stopped')}>
            <span className="mem__id">{m.id}</span>
            {rename?.id === m.id ? (
              <form className="btn-row mem__rename" onSubmit={e => { e.preventDefault(); void run(() => api.editMember(m.id, { name: rename.name })); }}>
                <input className="input input--name" aria-label="新しい名前" required maxLength={30} autoFocus value={rename.name} onChange={e => setRename({ id: m.id, name: e.target.value })} />
                <button type="submit" className="btn">保存</button>
                <button type="button" className="btn btn--text" onClick={() => setRename(null)}>やめる</button>
              </form>
            ) : (
              <>
                <span className="mem__name">{m.name}<small>{m.role === 'manager' ? '社員' : 'バイト'}
                  {!m.active ? '・停止中' : m.mustChange ? '・まだログインしていない（仮の暗証番号）' : ''}</small></span>
                {ask?.id === m.id ? (
                  <span className="btn-row">
                    <span className="desk__ask">{ask.what === 'pin' ? '今の番号は使えなくなります。' : 'ログインできなくなります。記録は残ります。'}</span>
                    <button type="button" className="btn btn--text" onClick={() => setAsk(null)}>やめる</button>
                    {ask.what === 'pin'
                      ? <button type="button" className="btn" onClick={() => { void run(async () => { const r = await api.resetPin(m.id); setSlip({ ...r, name: m.name }); setCopied(''); }); }}>再発行する</button>
                      : <button type="button" className="btn btn--danger" onClick={() => { void run(() => api.editMember(m.id, { active: false })); }}>停止する</button>}
                  </span>
                ) : (
                  <span className="btn-row">
                    <button type="button" className="btn btn--text" aria-label={m.name + 'の名前を直す'} onClick={() => setRename({ id: m.id, name: m.name })}>名前を直す</button>
                    {m.id !== me.id && m.active && <button type="button" className="btn btn--text" aria-label={m.name + 'の暗証番号を再発行'} onClick={() => setAsk({ id: m.id, what: 'pin' })}>暗証番号を再発行…</button>}
                    {m.id !== me.id && (m.active
                      ? <button type="button" className="btn btn--text" aria-label={m.name + 'を停止'} onClick={() => setAsk({ id: m.id, what: 'stop' })}>停止…</button>
                      : <button type="button" className="btn btn--text" aria-label={m.name + 'を再開'} onClick={() => { void run(() => api.editMember(m.id, { active: true })); }}>再開する</button>)}
                  </span>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </main>
  );
}
