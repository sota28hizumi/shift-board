// 社員側の入口．シフト表とメンバーの2画面．
import { useState } from 'react';
import { BrandMark } from '../components/icons';
import { AccountMenu, type AccountActions } from './ServerApp';
import { RosterPage } from './RosterPage';
import { MembersPage } from './MembersPage';

export function ManagerApp({ account }: { account: AccountActions }) {
  const [tab, setTab] = useState<'roster' | 'members'>('roster');
  return (
    <div className="app app--wide">
      <header className="app-head">
        <div className="brand">
          <BrandMark />
          <div className="brand__text"><h1 className="brand__name">シフト希望ボード</h1><p className="brand__sub">社員用</p></div>
        </div>
        <nav className="tabs" aria-label="画面の切り替え">
          {([['roster', 'シフト表'], ['members', 'メンバー']] as const).map(([k, label]) => (
            <button key={k} type="button" className="tabs__item" aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)}>{label}</button>
          ))}
        </nav>
        <AccountMenu account={account} />
      </header>
      {tab === 'roster'
        ? <RosterPage onExpired={account.onExpired} onMembers={() => setTab('members')} />
        : <MembersPage me={account.me} onExpired={account.onExpired} />}
    </div>
  );
}
