/** Build-only column encoding. Every entity/field is restored in its original order. */
import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';
import { stripNotes } from './strip-data-notes.ts';

type Dict = Record<string, unknown>;
// A nested stats object gets its own ordered field list. All other values pass through unchanged.
type Field = number | [string, number[]];

export function packTable(records: Record<string, Dict>) {
  const ids: string[] = [], shapeForRow: number[] = [], shapes: Field[][] = [];
  const byShape = new Map<string, number>(), byPath = new Map<string, number>();
  const names: string[] = [], columns: unknown[][] = [];
  function put(parent: string, key: string, value: unknown): number {
    const path = JSON.stringify([parent, key]);
    let c = byPath.get(path);
    if (c === undefined) {
      c = names.length;
      byPath.set(path, c); names.push(key); columns.push([]);
    }
    columns[c].push(value);
    return c;
  }
  for (const [id, record] of Object.entries(records)) {
    const fields = Object.entries(record).map(([key, value]): Field =>
      key === 'stats' && value !== null && typeof value === 'object' && !Array.isArray(value)
        ? [key, Object.entries(value).map(([sub, v]) => put(key, sub, v))]
        : put('', key, value));
    const signature = JSON.stringify(fields);
    let i = byShape.get(signature);
    if (i === undefined) {
      i = shapes.length; byShape.set(signature, i); shapes.push(fields);
    }
    ids.push(id); shapeForRow.push(i);
  }
  // For long columns of small integers, one UTF-16 unit stores each value exactly.
  // Original string/mixed columns remain arrays; the decoder never infers the value type.
  const packed = columns.map(c =>
    c.length >= 8 && c.every(v => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100)
      ? c.map(v => String.fromCharCode(32 + Number(v))).join('') : c
  );
  return [ids, shapeForRow, shapes, names, packed] as const;
}

export function worldModule(raw: any) {
  const world = stripNotes(raw) as Dict;
  const keys = Object.keys(world), tables: Dict = {}, other: Dict = {};
  for (const key of keys) {
    if (['persons','factions','regions'].includes(key)) tables[key] = packTable(world[key] as Record<string, Dict>);
    else other[key] = world[key];
  }
  // A field consumes the next value in its column only when present in this row's shape.
  // Missing and explicit null stay distinct, including when shapes alternate.
  return `const keys=${JSON.stringify(keys)},rest=${JSON.stringify(other)},tables=${JSON.stringify(tables)};
const unpack=([ids,shapeForRow,shapes,names,columns])=>{
  const next=columns.map(()=>0), field=c=>{
    const r=next[c]++, v=columns[c];
    return [names[c],typeof v==='string'?v.charCodeAt(r)-32:v[r]];
  };
  return Object.fromEntries(ids.map((id,row)=>[id,Object.fromEntries(
    shapes[shapeForRow[row]].map(f=>typeof f==='number'?field(f):[f[0],Object.fromEntries(f[1].map(field))])
  )]));
};
const world=Object.fromEntries(keys.map(k=>[k,Object.hasOwn(tables,k)?unpack(tables[k]):rest[k]]));
export default world;`;
}
export const packWorld=():Plugin=>({
 name:'history-sim:pack-national-world',apply:'build',enforce:'post',
 transform:{filter:{id:/\/data\/national\/world_1560\.json$/},async handler(_code,id){return {code:worldModule(JSON.parse(await readFile(id,'utf8'))),map:null};}},
});
