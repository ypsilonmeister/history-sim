import { describe, expect, it } from 'vitest';
import { IncidentConfig } from '../engine/incident/index.ts';
import { runWithNaming, toIndex } from '../engine/integration/runner.ts';
import { fixtureSource, NATIONAL_SHORT, OKEHAZAMA_SHORT } from '../test-fixtures/worlds.ts';
import { makeShareLink, MAX_SHARE_HASH, openShareLink } from './shareWorldline.ts';
import type { IncidentSettings } from './specimens.ts';

const base = 'https://example.org/history-sim/?tracking=SECRET&world=wrong#private';
const def = OKEHAZAMA_SHORT();
const source = fixtureSource(def);
const clean: IncidentSettings = { worldSeed: 7, amplitude: 30, interventions: [] };
const original = (s: IncidentSettings = clean) => runWithNaming(def.world,
  { ...s, registry: def.registry, config: new IncidentConfig(s.configOverrides) });
const link = makeShareLink(base, def, clean, original());
const change = (fn: (x: Record<string, unknown>) => void) => {
  const u = new URL(link);
  const x = JSON.parse(Buffer.from(u.hash.split('=')[1], 'base64url').toString());
  fn(x); u.hash = '#worldline=' + Buffer.from(JSON.stringify(x)).toString('base64url'); return u.href;
};

describe('共有リンク: 入力、版、結果は別々に照合する', () => {
  it.each([OKEHAZAMA_SHORT(), NATIONAL_SHORT()])('$id: 別の窓口で手入れ・機構と同じ年代記を再現する', async world => {
    const at = toIndex(world.world.period.start);
    const target = world.world.factions[world.defaultFocus].head!;
    const s: IncidentSettings = { worldSeed: 73, amplitude: 20, configOverrides: { STRATEGIC_GOAL_ENABLED: 1, INVASION_MEMORY_MONTHS: 12 },
      interventions: [{ month_index: at, kind: 'set_stat', person_id: target, stat: 'leadership', value: 12 },
        { month_index: at, kind: 'set_stat', person_id: target, stat: 'vitality', value: 80 },
        { month_index: at, kind: 'set_resource', target_type: 'faction', target_id: world.defaultFocus, field: 'exhaustion', value: 3 }] };
    const run = (w: typeof world, k: IncidentSettings) => runWithNaming(w.world, {
      ...k, registry: w.registry, config: new IncidentConfig(k.configOverrides),
    });
    const before = run(world, s);
    const url = makeShareLink(base, world, s, before);
    expect(url).not.toMatch(/SECRET|private/);
    const loaded = await openShareLink(url, fixtureSource(structuredClone(world)));
    expect(loaded.start.settings).toEqual(s);
    const after = run(loaded.def, loaded.start.settings);
    expect(after.stateHashes).toEqual(before.stateHashes);
    expect(after.chronicle).toEqual(before.chronicle);
    expect(after.chronicle.filter(i => i.kind === 'intervention')).toHaveLength(s.interventions.length);
    expect(() => loaded.start.verify(after)).not.toThrow();
  });
  it.each([
    ['未知の版', change(x => x.v = 9)], ['ルール違い', change(x => x.rule = 'older')],
    ['世界データ違い', change(x => x.data = 'f'.repeat(64))], ['本文にない世界', link.replace('world=okehazama_world', 'world=other')],
    ['余計な私信', change(x => x.note = 'private')], ['未知の設定', change(x => x.switches = { SECRET: 1 })],
    ['危険なキー', change(x => x.switches = JSON.parse('{"__proto__":1}'))],
    ['範囲外', change(x => x.amp = 501)], ['非整数', change(x => x.seed = 0.5)],
    ['未知の手入れ', change(x => x.edits = [{ kind: 'whatever' }])], ['壊れた符号', link.split('#')[0] + '#worldline=!'],
    ['サイズ超過', link.split('#')[0] + '#worldline=' + 'A'.repeat(MAX_SHARE_HASH)],
  ])('%sを通常世界に読み替えない', async (_, url) => { await expect(openShareLink(url, source)).rejects.toThrow(); });
  it('同じ版名のまま変わった世界と結果も検出', async () => {
    const other = structuredClone(def);
    other.world.persons[other.world.factions[other.defaultFocus].head!].stats.leadership++;
    await expect(openShareLink(link, fixtureSource(other))).rejects.toThrow('世界データ');
    const loaded = await openShareLink(change(x => x.result = '0'.repeat(64)), source);
    expect(() => loaded.start.verify(original())).toThrow('一致');
  });
  it('48件超や、余分な自由記述を含む手入れを出力しない', () => {
    expect(() => makeShareLink(base, def, { ...clean, interventions: Array(49).fill({}) }, original())).toThrow('48');
    const edit = { kind: 'kill_person', month_index: toIndex(def.world.period.start), person_id: 'nobunaga', note: 'SECRET' };
    expect(() => makeShareLink(base, def, { ...clean, interventions: [edit] }, original())).toThrow();
  });
});
