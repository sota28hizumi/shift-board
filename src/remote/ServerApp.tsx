// サーバー版の入口．ログインの状態と役割で画面を分ける．
import { useCallback, useEffect, useState } from 'react';
import { api, message, type Me } from './api';
import { ChangePin, Login, Setup, SetupElsewhere } from './Login';
import { StaffApp } from './StaffApp';
import { ManagerApp } from './ManagerApp';

export interface AccountActions { me: Me; onLogout: () => void; onChangePin: () => void; onExpired: () => void }

export function ServerApp() {
  const [me, setMe] = useState<Me | null>(null);
  const [view, setView] = useState<'loading' | 'error' | 'setup' | 'elsewhere' | 'login' | 'pin' | 'app'>('loading');
  const [err, setErr] = useState('');

  const enter = useCallback((m: Me) => { setMe(m); setView(m.mustChange ? 'pin' : 'app'); }, []);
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
    onLogout: () => { api.logout().catch(() => { /* つながらなくても画面は閉じる */ }).finally(() => { setMe(null); setView('login'); }); },
    onChangePin: () => setView('pin'),
    onExpired: () => { setMe(null); setView('login'); },
  };
  return me.role === 'manager' ? <ManagerApp key={me.id} account={account} /> : <StaffApp key={me.id} account={account} />;
}

export function AccountMenu({ account }: { account: AccountActions }) {
  return (
    <div className="account">
      <span className="account__name">{account.me.name}<small>{account.me.id}</small></span>
      <button type="button" className="btn btn--text" onClick={account.onChangePin}>暗証番号を変える</button>
      <button type="button" className="btn btn--text" onClick={account.onLogout}>ログアウト</button>
    </div>
  );
}
