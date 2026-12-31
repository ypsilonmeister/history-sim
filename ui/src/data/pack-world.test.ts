import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { worldModule } from '../../scripts/pack-world';
import { stripNotes } from '../../scripts/strip-data-notes';
async function decode(raw:unknown) {
  const spec='data:text/javascript;base64,'+Buffer.from(worldModule(raw)).toString('base64');
  return (await import(/* @vite-ignore */ spec)).default;
}
describe('全国世界データの可逆テーブル化',()=>{
  it.each(['national/world_1560', 'owari/world_1552', 'integration/okehazama_world'])(
    '%s: 正本の調査メモを除いたJSONと値・キー順が完全一致する',async(file)=>{
    const w=JSON.parse(readFileSync(new URL(`../../../data/${file}.json`,import.meta.url),'utf8'));
    expect(JSON.stringify(await decode(w))).toBe(JSON.stringify(stripNotes(w)));
  });
  it('離れた同型行・能力の順序・欠測・数値境界を元どおりに戻し、各行を独立に保つ', async()=>{
    const persons: Record<string, unknown> = {};
    // bounded は交互の両形状にまたがって 0–100 の整数だけを含む。
    for(let i=0;i<24;i++){
      persons['p'+i] = i%2===0
        ? {stats:{lead:i<2?0:100, valor:i}, bounded:i%4===0?0:100, list:[], nullable:null, untouched:i/2-3.5, label:'42'}
        : {label:'42', stats:{valor:101+i, lead:-i}, list:[], bounded:i, nullable:null};
    }
    Object.assign(persons, {p24:{stats:null}, p25:{stats:[]}, p26:{stats:{}}, p27:{}});
    const raw={persons};
    const decoded=await decode(raw);
    expect(JSON.stringify(decoded)).toBe(JSON.stringify(raw));
    decoded.persons.p0.stats.lead=-1;
    decoded.persons.p0.list.push('test');
    expect(decoded.persons.p2.stats.lead).toBe(100);
    expect(decoded.persons.p2.list).toEqual([]);
  });
  it('キー順の違う行、null、空テーブル、通常の世界項目を保持する',async()=>{
    const w={meta:{note:'audit',version:1},persons:{p:{alive:true,role:'head'},q:{role:'lord',alive:false},r:{alive:null}},regions:{},factions:{'2':{head:null},'1':{head:'p'}},period:{start:[1560,5]},relations:[]};
    expect(JSON.stringify(await decode(w))).toBe(JSON.stringify(stripNotes(w)));
  });
  it('lineage（houses / parentage / memberships / その他）をキー順と独立性を保って復元する', async () => {
    const raw = {
      persons: {},
      lineage: {
        houses: { h1: {}, h2: { prior_split_authority: { basis: 'inference', source: 'https://example.test' } } },
        parentage: { p2: { father: 'p1', mother: null }, p3: { mother: 'p0', father: null } },
        memberships: [
          { person: 'p1', house: 'h1', kind: 'birth', from: null, to: null },
          { person: 'p2', house: 'h1', kind: 'adoption', from: 18720, to: null },
        ],
        unions: [{ a: 'p1', b: 'p0', from: null, to: null }],
        extra: 'keep',
      },
    };
    const decoded = await decode(raw);
    expect(JSON.stringify(decoded)).toBe(JSON.stringify(raw));
    decoded.lineage.memberships[0].kind = 'changed';
    expect(decoded.lineage.memberships[1].kind).toBe('adoption');
  });
});
