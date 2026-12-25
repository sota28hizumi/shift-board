// 日時の表示．端末のタイムゾーンで出す．
import { DOW } from './constants.ts';
import { pad2 } from './time.ts';

/** 12/30(水) 23:59 */
export function fmtWhen(t: number): string {
  const d = new Date(t);
  return (d.getMonth() + 1) + '/' + d.getDate() + '(' + DOW[d.getDay()] + ') ' + d.getHours() + ':' + pad2(d.getMinutes());
}
