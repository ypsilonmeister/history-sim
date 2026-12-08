/** 和暦（永禄）と旧暦月の表記。西暦月への単純置換はしない。 */

const KANJI = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
const EIROKU_FIRST = 1558;

export const eraYear = (year: number) => {
  const n = year - EIROKU_FIRST + 1;
  return `永禄${n === 1 ? '元' : KANJI[n]}年`;
};
export const eraMonth = (year: number, month: number) => `${eraYear(year)} ${KANJI[month]}月`;
export const season = (month: number) => ['春', '夏', '秋', '冬'][Math.floor((month - 1) / 3)];
