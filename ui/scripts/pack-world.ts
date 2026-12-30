/** Build-only lossless table encoding for the national world. Field and entity insertion order are preserved. */
import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';
import { stripNotes } from './strip-data-notes';

type Dict = Record<string, unknown>;
type Row = [string, number, unknown[]];
export function packTable(records: Record<string,Dict>) {
  const shapes:string[][]=[], rows:Row[]=[], byShape=new Map<string,number>();
  for(const [id, record] of Object.entries(records)){
    const keys=Object.keys(record), k=JSON.stringify(keys);
    let idx=byShape.get(k);
    if(idx===undefined){idx=shapes.length;shapes.push(keys);byShape.set(k,idx);}
    rows.push([id,idx,keys.map(key=>record[key])]);
  }
  return [shapes,rows] as const;
}
export function worldModule(raw: any) {
  const world=stripNotes(raw) as Dict;
  const keys=Object.keys(world);
  const tables:Dict={}, other:Dict={};
  for(const key of keys){
    if(['persons','factions','regions'].includes(key))tables[key]=packTable(world[key] as Record<string,Dict>);
    else other[key]=world[key];
  }
  return `const keys=${JSON.stringify(keys)},rest=${JSON.stringify(other)},tables=${JSON.stringify(tables)};
const unpack=([shapes,rows])=>Object.fromEntries(rows.map(([id,i,v])=>[id,Object.fromEntries(shapes[i].map((key,j)=>[key,v[j]]))]));
const world=Object.fromEntries(keys.map(k=>[k,Object.hasOwn(tables,k)?unpack(tables[k]):rest[k]]));
export default world;`;
}
export const packWorld=():Plugin=>({
 name:'history-sim:pack-national-world',apply:'build',enforce:'post',
 transform:{filter:{id:/\/data\/national\/world_1560\.json$/},async handler(_code,id){return {code:worldModule(JSON.parse(await readFile(id,'utf8'))),map:null};}},
});
