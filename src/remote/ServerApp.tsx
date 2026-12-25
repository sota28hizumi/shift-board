// サーバー版の入口．ログインの状態と役割で画面を分ける．
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { api, message, setActingAs, type Me } from './api';
import { ChangePin, Login, Setup, SetupElsewhere } from './Login';
import { StaffApp } from './StaffApp';
import { ManagerApp } from './ManagerApp';

export interface AccountActions {
  me: Me;
  onLogout: (discard?: boolean) => void;
  /** ログアウトを止めている理由 */
  stuck: '' | 'busy' | 'unsaved' | 'failed';
  onChangePin: () => void;
  onExpired: () => void;
  /** 画面を離れる前に，たまっている入力を保存する．保存しきれたら true */
  settle: MutableRefObject<(() => Promise<boolean>) | null>;
}

export function ServerApp() {
  const [me, setMe] = useState<Me | null>(null);
  const [view, setView] = useState<'loading' | 'error' | 'setup' | 'elsewhere' | 'login' | 'pin' | 'app'>('loading');
  const [err, setErr] = useState('');
  const [stuck, setStuck] = useState<AccountActions['stuck']>('');
  const settle = useRef<(() => Promise<boolean>) | null>(null);

  const leave = useCallback(() => { setActingAs(null); setMe(null); setStuck(''); setView('login'); }, []);
  const enter = useCallback((m: Me) => { setActingAs(m.id); setStuck(''); setMe(m); setView(m.mustChange ? 'pin' : 'app'); }, []);
  const load = useCallback(async () => {
    setView('loading');
    try {
      const s = await api.session();
      if (s.member) enter(s.member);
      else setView(s.setup === 'here' ? 'setup' : s.setup === 'elsewhere' ? 'elsewhere' : 'login');
    } catch (e) { setErr(message(e)); setView('error'); }
  }, [enter]);
  useEffect(() => { void load(); }, [load]);

  if (view === 'loading') return <p className="gate" role="status">読み込んでいます…</p>;
  if (view === 'error') return (
    <main className="gate"><p className="msg is-err" role="alert">{err}</p>
      <button type="button" className="btn" onClick={() => { void load(); }}>もう一度つなぐ</button></main>
  );
  if (view === 'setup') return <Setup onDone={enter} />;
  if (view === 'elsewhere') return <SetupElsewhere />;
  if (view === 'login' || !me) return <Login onDone={enter} />;
  if (view === 'pin') return <ChangePin me={me} onDone={enter} onCancel={me.mustChange ? undefined : () => setView('app')} />;

  const account: AccountActions = {
    me,
    stuck, settle,
    onLogout: async discard => {
      setStuck('busy');
      if (!discard && settle.current && !await settle.current()) { setStuck('unsaved'); return; }
      // つながらないまま画面だけ閉じると，ログインが残ったまま次の人に渡ってしまう
      try { await api.logout(); leave(); } catch { setStuck('failed'); }
    },
    onChangePin: async () => { await settle.current?.(); setView('pin'); },
    onExpired: leave,
  };
  return me.role === 'manager' ? <ManagerApp key={me.id} account={account} /> : <StaffApp key={me.id} account={account} />;
}

export function AccountMenu({ account }: { account: AccountActions }) {
  return (
    <div className="account">
      <span className="account__name">{account.me.name}<small>{account.me.id}</small></span>
      <button type="button" className="btn btn--text" onClick={account.onChangePin}>暗証番号を変える</button>
      <button type="button" className="btn btn--text" disabled={account.stuck === 'busy'} onClick={() => account.onLogout()}>ログアウト</button>
      {account.stuck === 'unsaved' && (
        <p className="account__stuck" role="alert">まだ保存できていない入力があります。電波を確かめてもう一度押すか，
          <button type="button" className="btn btn--text" onClick={() => account.onLogout(true)}>入力を捨ててログアウト</button></p>
      )}
      {account.stuck === 'failed' && <p className="account__stuck" role="alert">サーバーにつながらず，まだログアウトできていません。もう一度押してください。</p>}
    </div>
  );
}
