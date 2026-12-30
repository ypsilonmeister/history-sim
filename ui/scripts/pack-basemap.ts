/** 配布時だけ全国地形図の SVG を辞書符号化する。丸めも間引きもせず、元の d 属性をそのまま復元する。 */
import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';

type Basemap = typeof import('../src/data/generated/national-basemap.json');
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#%&()*+,/:;<=>?@[]^_{|}~";
const number = / ?-?(?:\d*\.)?\d+/g;

export function basemapModule(map: Basemap): string {
  const paths = [map.land, map.hills, ...map.rivers.map(r => r.d)];
  // パスに元からある文字は符号に使わない。SVG の命令・区切り・符号は解釈せず、そのまま残す。
  const used = new Set(paths.join(''));
  const alphabet = [...ALPHABET].filter(ch => !used.has(ch)).join('');
  const freq = new Map<string, number>();
  for (const path of paths) for (const word of path.match(number) ?? []) freq.set(word, (freq.get(word) ?? 0) + 1);
  const score = (word: string) => (word.length - 1) * freq.get(word)!;
  const words = [...freq.keys()].filter(word => score(word) > 0)
    .sort((a, b) => score(b) - score(a)).slice(0, alphabet.length);
  const lookup = new Map(words.map((word, i) => [word, alphabet[i]]));
  const pack = (path: string) => path.replace(number, word => lookup.get(word) ?? word);
  const encoded = { ...map, land: pack(map.land), hills: pack(map.hills), rivers: map.rivers.map(r => ({ ...r, d: pack(r.d) })) };

  // 辞書・復元処理も全国版の同じ静的チャンクに同梱。外部ファイルや非同期処理を増やさない。
  const tokens = alphabet.slice(0, words.length);
  // 文字クラスのメタ文字も文字通りに扱う。空の辞書では何も置換しない。
  const pattern = '[' + tokens.replace(/[\\\]\[\^\-]/g, '\\$&') + ']';
  return `const keys=${JSON.stringify(tokens)},words=${JSON.stringify(words)},pattern=new RegExp(${JSON.stringify(pattern)},"g");
const expand=s=>s.replace(pattern,c=>words[keys.indexOf(c)]);
const map=${JSON.stringify(encoded)};
map.land=expand(map.land);map.hills=expand(map.hills);
for(const river of map.rivers)river.d=expand(river.d);
export const land=map.land,hills=map.hills,rivers=map.rivers;
export default map;`;
}

export const packBasemap = (): Plugin => ({
  name: 'history-sim:pack-national-basemap',
  apply: 'build',
  enforce: 'post',
  transform: {
    filter: { id: /\/ui\/src\/data\/generated\/national-basemap\.json$/ },
    async handler(_code, id) {
      // Vite の JSON→JS 結果を文字列置換せず、同じ正本から通常の default export を組み立てる。
      return { code: basemapModule(JSON.parse(await readFile(id, 'utf8'))), map: null };
    },
  },
});
