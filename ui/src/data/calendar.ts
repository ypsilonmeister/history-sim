/** 和暦と旧暦月の表記。西暦月への単純置換はしない。 */

const KANJI = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
// 改元月から新しい元号を表示（島田市の年表、data/owari/sources/owari.json）。
const eras = [
  ['天正', 1573, 7], ['元亀', 1570, 4], ['永禄', 1558, 2], ['弘治', 1555, 10], ['天文', 1532, 7],
] as const;

export const eraYear = (year: number, month = 12) => {
  const era = eras.find(([, y, m]) => year > y || year === y && month >= m);
  if (!era || year > 1573) return `${year}年`;
  const n = year - era[1] + 1;
  const numeral = n < 10 ? KANJI[n] : (n < 20 ? '' : KANJI[Math.floor(n / 10)]) + '十' + KANJI[n % 10];
  return `${era[0]}${n === 1 ? '元' : numeral}年`;
};
export const eraMonth = (year: number, month: number) => `${eraYear(year, month)} ${KANJI[month]}月`;
export const season = (month: number) => ['春', '夏', '秋', '冬'][Math.floor((month - 1) / 3)];
