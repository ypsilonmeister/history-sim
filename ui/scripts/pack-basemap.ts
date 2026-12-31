/** 配布時だけ全国地形図・中部形状の SVG を可逆数値符号化する。丸めも間引きもせず、元の d 属性をそのまま復元する。 */
import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';

type Basemap = typeof import('../src/data/generated/national-basemap.json');

// JSON 文字列でエスケープ不要な 1 バイト ASCII 91 文字（35..91, 93..126）
const toChar = (n: number): string => String.fromCharCode(n < 57 ? n + 35 : n + 36);
const fromCode = (c: number): number => (c < 92 ? c - 35 : c - 36);

function encodeTenths(t: number): string {
  const u = t >= 0 ? t * 2 : -t * 2 - 1;
  if (u < 81) return toChar(3 + u);
  if (u < 627) {
    const v = u - 81;
    return toChar(84 + Math.floor(v / 91)) + toChar(v % 91);
  }
  let v = u - 627;
  let out = toChar(90);
  while (v >= 45) {
    out += toChar(45 + (v % 45));
    v = Math.floor(v / 45);
  }
  return out + toChar(v);
}

function encodeSvgPath(path: string, cmds: string, delta: boolean): string | null {
  const tokenRe = new RegExp(`([${cmds}])|(-?(?:\\d*\\.)?\\d+)`, 'g');
  let out = '';
  let pair = 0;
  let px = 0;
  let py = 0;
  let inDelta = false;
  for (const m of path.matchAll(tokenRe)) {
    if (m[1]) {
      const ci = cmds.indexOf(m[1]);
      if (ci < 0) return null;
      out += toChar(ci);
      if (delta) {
        if (m[1] === cmds[0]) { inDelta = false; pair = 0; }
        else if (m[1] === cmds[1]) { inDelta = true; pair = 0; }
        else { inDelta = false; pair = 0; }
      }
    } else {
      const num = Number(m[2]);
      if (!Number.isFinite(num)) return null;
      const t = Math.round(num * 10);
      if (delta) {
        if (inDelta) {
          if (pair % 2 === 0) { out += encodeTenths(t - px); px = t; }
          else { out += encodeTenths(t - py); py = t; }
        } else {
          out += encodeTenths(t);
          if (pair % 2 === 0) px = t; else py = t;
        }
        pair++;
      } else {
        out += encodeTenths(t);
      }
    }
  }
  return out;
}

function decodeSvgPath(s: string, cmds: string, fixed1: boolean, delta: boolean): string {
  let out = '';
  let prevNum = false;
  let pair = 0;
  let px = 0;
  let py = 0;
  let inDelta = false;
  for (let i = 0; i < s.length;) {
    const c = fromCode(s.charCodeAt(i++));
    if (c < 3) {
      out += cmds[c];
      prevNum = false;
      if (delta) { inDelta = c === 1; pair = 0; }
      continue;
    }
    let u: number;
    if (c < 84) u = c - 3;
    else if (c < 90) u = 81 + (c - 84) * 91 + fromCode(s.charCodeAt(i++));
    else {
      let v = 0;
      let mul = 1;
      for (;;) {
        const d = fromCode(s.charCodeAt(i++));
        if (d < 45) { v += d * mul; break; }
        v += (d - 45) * mul;
        mul *= 45;
      }
      u = 627 + v;
    }
    let t = u & 1 ? -((u + 1) / 2) : u / 2;
    if (delta) {
      if (inDelta) {
        if (pair % 2 === 0) { t += px; px = t; }
        else { t += py; py = t; }
      } else {
        if (pair % 2 === 0) px = t; else py = t;
      }
      pair++;
    }
    const neg = t < 0;
    const a = neg ? -t : t;
    const q = Math.floor(a / 10);
    const r = a % 10;
    const str = fixed1
      ? `${neg ? '-' : ''}${q}.${r}`
      : `${neg ? '-' : ''}${r ? (q ? `${q}.${r}` : `.${r}`) : q}`;
    if (prevNum && (fixed1 || !neg)) out += ' ';
    out += str;
    prevNum = true;
  }
  return out;
}

function tryEncodeAll(paths: string[], cmds: string, fixed1: boolean, delta: boolean): string[] | null {
  const encoded: string[] = [];
  for (const path of paths) {
    const enc = encodeSvgPath(path, cmds, delta);
    if (enc === null || decodeSvgPath(enc, cmds, fixed1, delta) !== path) return null;
    encoded.push(enc);
  }
  return encoded;
}

export function basemapModule(map: Basemap): string {
  const paths = [map.land, map.hills, ...map.rivers.map((r) => r.d)];
  const encodedPaths = tryEncodeAll(paths, 'Mlz', false, false);
  if (!encodedPaths) {
    return `const map=${JSON.stringify(map)};
export const land=map.land,hills=map.hills,rivers=map.rivers;
export default map;`;
  }
  const encoded = {
    ...map,
    land: encodedPaths[0],
    hills: encodedPaths[1],
    rivers: map.rivers.map((r, i) => ({ ...r, d: encodedPaths[i + 2] })),
  };
  return `const F=c=>c<92?c-35:c-36,C="Mlz";
const expand=s=>{
  let o="",p=0;
  for(let i=0;i<s.length;){
    const c=F(s.charCodeAt(i++));
    if(c<3){o+=C[c];p=0;continue;}
    let u;
    if(c<84)u=c-3;
    else if(c<90)u=81+(c-84)*91+F(s.charCodeAt(i++));
    else{let v=0,m=1;for(;;){const d=F(s.charCodeAt(i++));if(d<45){v+=d*m;break;}v+=(d-45)*m;m*=45;}u=627+v;}
    const t=u&1?-(u+1)/2:u/2,a=t<0?-t:t,q=Math.floor(a/10),r=a%10;
    if(p&&t>=0)o+=" ";
    o+=(t<0?"-":"")+(r?(q?q+"."+r:"."+r):q);p=1;
  }
  return o;
};
const map=${JSON.stringify(encoded)};
map.land=expand(map.land);map.hills=expand(map.hills);
for(const river of map.rivers)river.d=expand(river.d);
export const land=map.land,hills=map.hills,rivers=map.rivers;
export default map;`;
}

export function chubuShapesModule(shapes: Record<string, string>): string {
  const entries = Object.entries(shapes);
  const encodedPaths = tryEncodeAll(entries.map(([, d]) => d), 'MLZ', true, true);
  if (!encodedPaths) return `export default ${JSON.stringify(shapes)};`;
  const encoded = Object.fromEntries(entries.map(([k], i) => [k, encodedPaths[i]]));
  return `const F=c=>c<92?c-35:c-36,C="MLZ";
const expand=s=>{
  let o="",p=0,k=0,x=0,y=0,d=0;
  for(let i=0;i<s.length;){
    const c=F(s.charCodeAt(i++));
    if(c<3){o+=C[c];p=0;d=c===1?1:0;k=0;continue;}
    let u;
    if(c<84)u=c-3;
    else if(c<90)u=81+(c-84)*91+F(s.charCodeAt(i++));
    else{let v=0,m=1;for(;;){const b=F(s.charCodeAt(i++));if(b<45){v+=b*m;break;}v+=(b-45)*m;m*=45;}u=627+v;}
    let t=u&1?-(u+1)/2:u/2;
    if(d){if(k%2===0){t+=x;x=t;}else{t+=y;y=t;}}else{if(k%2===0)x=t;else y=t;}
    k++;
    const a=t<0?-t:t,q=Math.floor(a/10),r=a%10;
    if(p)o+=" ";
    o+=(t<0?"-":"")+q+"."+r;p=1;
  }
  return o;
};
const raw=${JSON.stringify(encoded)};
export default Object.fromEntries(Object.entries(raw).map(([k,v])=>[k,expand(v)]));`;
}

export const packBasemap = (): Plugin => ({
  name: 'history-sim:pack-national-basemap',
  apply: 'build',
  enforce: 'post',
  transform: {
    filter: { id: /\/ui\/src\/data\/generated\/(national-basemap|chubu-shapes)\.json$/ },
    async handler(_code, id) {
      const normalized = id.replaceAll('\\', '/');
      const data = JSON.parse(await readFile(id, 'utf8'));
      const code = normalized.endsWith('/chubu-shapes.json')
        ? chubuShapesModule(data)
        : basemapModule(data);
      return { code, map: null };
    },
  },
});
