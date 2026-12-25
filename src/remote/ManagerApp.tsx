// 社員側の画面（次の PR で作る）．
import { AccountMenu, type AccountActions } from './ServerApp';

export function ManagerApp({ account }: { account: AccountActions }) {
  return <main className="gate"><p>社員用の画面は準備中です。</p><AccountMenu account={account} /></main>;
}
