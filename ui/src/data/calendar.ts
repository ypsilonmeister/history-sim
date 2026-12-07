/** 和暦（永禄）と旧暦月の表記。西暦月への単純置換はしない。 */
import type { HistoricalEvent } from '../engine/types';

const KANJI = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
const EIROKU_FIRST = 1558;

export const eraYear = (year: number) => {
  const n = year - EIROKU_FIRST + 1;
  return `永禄${n === 1 ? '元' : KANJI[n]}年`;
};
export const eraMonth = (year: number, month: number) => `${eraYear(year)} ${KANJI[month]}月`;
export const season = (month: number) => ['春', '夏', '秋', '冬'][Math.floor((month - 1) / 3)];

const ym = (monthPos: number) => {
  const idx = 1560 * 12 + 5 + monthPos;
  return { year: Math.floor((idx - 1) / 12), month: ((idx - 1) % 12) + 1 };
};

export function monthLabel(monthPos: number): string {
  if (monthPos < 0) return `${eraMonth(1560, 5)}（開始前）`;
  const { year, month } = ym(monthPos);
  return eraMonth(year, month);
}

/** 年精度イベントは内部配置月を史実月として見せない */
export function eventDate(ev: HistoricalEvent | undefined, year: number, month: number): string {
  return ev?.date.precision === 'year' ? `${eraYear(year)}内` : eraMonth(year, month);
}
