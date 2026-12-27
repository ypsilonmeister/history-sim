/** 共有するのは再演の入力だけ。標本名・注記・端末の保存内容・表示状態は含めない。 */
import type { WorldDef, WorldSource } from '../data/worldDef.ts';
import { IncidentConfig, RULE_VERSION, type Intervention } from '../engine/incident/index.ts';
import { sha256Strict } from '../engine/incident/pycompat.ts';
import { toIndex, type IntegrationResult } from '../engine/integration/runner.ts';
import { STAT_LABELS, RELATION_LABELS } from '../engine/integration/text.ts';
import { MECHANISM_SWITCHES } from './mechanismSwitches.ts';
import type { IncidentSettings } from './specimens.ts';

const PREFIX = '#worldline=';
export const MAX_SHARE_HASH = 8192;
export const MAX_INTERVENTIONS = 48;
const invalid = (message = '共有リンクの条件が不正です。'): never => { throw new Error(message); };
function requireThat(ok: unknown, message?: string): asserts ok { if (!ok) invalid(message); }
function record(x: unknown): x is Record<string, unknown> { return !!x && typeof x === 'object' && !Array.isArray(x); }
function shape(x: unknown, keys: string): asserts x is Record<string, unknown> {
  const fields = keys.split(' ');
  requireThat(record(x) && Object.keys(x).length === fields.length && fields.every(k => Object.hasOwn(x, k)));
}
function integer(x: unknown, min: number, max: number): x is number {
  return typeof x === 'number' && Number.isSafeInteger(x) && x >= min && x <= max;
}
const id = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(x)
  && !Object.hasOwn(Object.prototype, x);
const fields: Record<string, string[]> = {
  region: ['population', 'kokudaka', 'devastation', 'garrison', 'mobilizable_troops', 'supply_stock'],
  faction: ['treasury_supply', 'maintainable_troops', 'exhaustion'],
  campaign: ['troops_active', 'supply_carried'],
};
function intervention(x: unknown, def: WorldDef): Intervention {
  requireThat(record(x) && integer(x.month_index, toIndex(def.world.period.start), toIndex(def.world.period.end)));
  const world = def.world;
  const person = (p: string) => Object.hasOwn(world.persons, p) || Object.hasOwn(world.births ?? {}, p);
  // 独立勢力は初期データにない。所属人物から構成できる ID は、実在月を再演時に検査する。
  const faction = (f: string) => Object.hasOwn(world.factions, f) || (f.startsWith('fac_ind_') && person(f.slice(8)));
  if (x.kind === 'set_stat' || x.kind === 'kill_person') {
    shape(x, x.kind === 'set_stat' ? 'month_index kind person_id stat value' : 'month_index kind person_id');
    requireThat(id(x.person_id) && person(x.person_id));
    if (x.kind === 'set_stat') requireThat(id(x.stat) && Object.hasOwn(STAT_LABELS, x.stat) && integer(x.value, 0, 100));
  } else if (x.kind === 'set_relation') {
    shape(x, 'month_index kind between relation');
    requireThat(Array.isArray(x.between) && x.between.length === 2 && x.between[0] !== x.between[1]
      && x.between.every(f => id(f) && faction(f))
      && (x.relation === null || (id(x.relation) && Object.hasOwn(RELATION_LABELS, x.relation))));
  } else if (x.kind === 'set_resource') {
    shape(x, 'month_index kind target_type target_id field value');
    const type = x.target_type, target = x.target_id;
    requireThat(id(type) && id(target) && id(x.field) && fields[type]?.includes(x.field)
      && integer(x.value, x.field === 'troops_active' ? 1 : 0, ['devastation', 'exhaustion'].includes(x.field) ? 100 : 1_000_000));
    // 作戦は再生中にも発生する。初期作戦、またはエンジンの ID 形式で実在の勢力・地域の組だけ許す。
    if (type === 'campaign') {
      const match = /^cmp-(\d{1,6})-(.+)$/.exec(target);
      requireThat(Object.hasOwn(world.campaigns, target) || (match && Object.keys(world.regions).some(r =>
        match[2].endsWith('-' + r) && faction(match[2].slice(0, -r.length - 1)))));
    } else requireThat(type === 'region' ? Object.hasOwn(world.regions, target) : faction(target));
  } else invalid();
  return x as unknown as Intervention;
}

function validate(def: WorldDef, seed: unknown, amp: unknown, list: unknown, raw: unknown): IncidentSettings {
  requireThat(integer(seed, 0, Number.MAX_SAFE_INTEGER) && integer(amp, 0, 500));
  requireThat(Array.isArray(list) && list.length <= MAX_INTERVENTIONS, '手入れは48件まで共有できます。');
  requireThat(record(raw));
  const configOverrides: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw)) {
    const sw = MECHANISM_SWITCHES.find(s => s.key === key);
    requireThat(sw && integer(value, 0, sw.kind === 'flag' ? 1 : (sw.max ?? 1_000_000)), '共有できない実験機構または設定値があります。');
    configOverrides[key] = value;
  }
  // 例: 集中と合力など、エンジンが定めたキー間制約も通す。
  try { new IncidentConfig(configOverrides); } catch { invalid('実験機構の設定値が不正です。'); }
  const interventions = list.map(x => intervention(x, def));
  return { worldSeed: seed, amplitude: amp, interventions,
    ...(Object.keys(configOverrides).length ? { configOverrides } : {}) };
}

function digest(input: unknown): string {
  const stable = JSON.stringify(input, (_k, value: unknown) => record(value)
    ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value);
  return Array.from(sha256Strict(stable), b => b.toString(16).padStart(2, '0')).join('');
}
const identities = new WeakMap<WorldDef, string>();
function dataIdentity(def: WorldDef): string {
  let cached = identities.get(def);
  if (!cached) {
    // 配布時に落とす調査メモ（meta の *note）だけは含めない。
    const { meta, ...world } = def.world;
    const cleanMeta = record(meta) ? Object.fromEntries(Object.entries(meta).filter(([k]) => k !== 'note' && !k.endsWith('_note'))) : meta;
    cached = digest([{ ...world, meta: cleanMeta }, def.registryVersion, def.reference, def.traceTargets, new IncidentConfig()]);
    identities.set(def, cached);
  }
  return cached;
}
type Outcome = Pick<IntegrationResult, 'chronicle' | 'state' | 'namingReport'>;
// RULE_VERSION が変わらない修正でも、年代記・終状態・命名が変われば同じ世界線として出さない。
const resultIdentity = (run: Outcome) => {
  const { meta: _meta, ...final } = run.state;
  return digest([final, run.chronicle, run.namingReport]);
};
export function makeShareLink(page: string, def: WorldDef, settings: IncidentSettings, run: Outcome): string {
  const s = validate(def, settings.worldSeed, settings.amplitude, settings.interventions, settings.configOverrides ?? {});
  const json = JSON.stringify({ v: 1, world: def.id, rule: RULE_VERSION, data: dataIdentity(def), result: resultIdentity(run),
    seed: s.worldSeed, amp: s.amplitude, edits: s.interventions, switches: s.configOverrides ?? {} });
  const token = btoa(String.fromCharCode(...new TextEncoder().encode(json))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  requireThat(token.length + PREFIX.length <= MAX_SHARE_HASH, '共有リンクが長すぎます（上限8192文字）。');
  const url = new URL(page);
  requireThat(['https:', 'http:'].includes(url.protocol));
  url.username = ''; url.password = ''; url.search = ''; url.searchParams.set('world', def.id); url.hash = PREFIX + token;
  return url.href;
}
export async function openShareLink(page: string, worlds: WorldSource) {
  const url = new URL(page);
  requireThat(url.hash.startsWith(PREFIX) && url.hash.length <= MAX_SHARE_HASH);
  const token = url.hash.slice(PREFIX.length);
  requireThat(/^[a-zA-Z0-9_-]+$/.test(token));
  let x: unknown;
  try {
    const bin = atob(token.replace(/-/g, '+').replace(/_/g, '/'));
    x = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
  } catch { invalid(); }
  requireThat(record(x) && x.v === 1, '未対応の共有リンク形式です。');
  shape(x, 'v world rule data result seed amp edits switches');
  requireThat(x.rule === RULE_VERSION, 'ルールの版が異なるため、この世界線を再現できません。');
  requireThat(id(x.world) && worlds.ids().includes(x.world), '共有された世界を利用できません。');
  const query = url.searchParams.getAll('world');
  requireThat(!query.length || (query.length === 1 && query[0] === x.world), 'リンクの世界指定が一致しません。');
  requireThat(typeof x.data === 'string' && /^[0-9a-f]{64}$/.test(x.data) && typeof x.result === 'string' && /^[0-9a-f]{64}$/.test(x.result));
  const def = await worlds.load(x.world);
  requireThat(def.id === x.world && dataIdentity(def) === x.data, '世界データ・命名規則または既定設定の版が異なるため、再現できません。');
  const settings = validate(def, x.seed, x.amp, x.edits, x.switches);
  const expected = x.result;
  return { def, start: { settings, notice: '共有リンクの世界線を再現しました（標本箱には保存していません）',
    verify: (run: Outcome) => requireThat(resultIdentity(run) === expected, '再演結果が共有元と一致しません。') } };
}
