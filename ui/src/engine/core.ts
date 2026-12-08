/** 台本型エンジン（正本）。凍結した engine/core.py からの移植。意味論を変えたら golden を更新する（npm run golden）。 */
import { sha256 } from './sha256';
import type {
  ChronicleEntry, Condition, Effect, EventDiagnostic, GenericTemplate, HistoricalEvent, Layer,
  Outcome, Quantity, Relation, SimState,
} from './types';

export const BAND = { close: 300, normal: 120, wide: 40 } as const;
export const FACTOR_BONUS = 100;
export const FICTION_LEVELS = new Set(['low', 'medium', 'high']);
export const DEFAULT_PULLBACK_RATES: Record<Layer, number> = { L0: 0.15, L1: 0.1, L2: 0.05, L3: 0.02 };
export const GENERIC_BLANK_MONTH_CHANCE = 300;
export const ALLOWED_GENERIC_EFFECT_TYPES = ['generic_counter', 'generic_flag', 'generic_note'];

export class IsolationError extends Error {
  name = 'IsolationError';
}

export function keyedRoll(seed: number, targetId: string, n: number): number {
  const digest = sha256(`${seed}:${targetId}:${n}`);
  const head = new DataView(digest.buffer).getBigUint64(0);
  return Number(head % 1000n);
}

const sameSet = (a: string[], b: string[]) =>
  a.every((x) => b.includes(x)) && b.every((x) => a.includes(x));

export function check(state: SimState, cond: Condition): boolean {
  switch (cond.type) {
    case 'alive':
      return state.persons[cond.person].alive === true;
    case 'dead':
      return state.persons[cond.person].alive === false;
    case 'controls':
      return state.regions[cond.region].controller === cond.faction;
    case 'faction_exists':
      return state.factions[cond.faction].exists === true;
    case 'flag':
      return (state.flags[cond.flag] ?? false) === cond.value;
    case 'relation':
      return state.relations.some((r) => sameSet(r.between, cond.between) && r.kind === cond.kind);
    case 'stat':
      return (state.persons[cond.person].stats?.[cond.stat] ?? 0) >= cond.gte;
    default:
      throw new Error(`unknown precondition type: ${(cond as { type: string }).type}`);
  }
}

export function applyEffect(state: SimState, eff: Effect): void {
  switch (eff.type) {
    case 'death':
      state.persons[eff.person].alive = false;
      break;
    case 'succession': {
      const old = state.factions[eff.faction].head;
      if (state.persons[old]) state.persons[old].role = 'former_head';
      state.factions[eff.faction].head = eff.new_head;
      state.persons[eff.new_head].role = 'head';
      break;
    }
    case 'control':
      state.regions[eff.region].controller = eff.faction;
      break;
    case 'flag':
      state.flags[eff.flag] = eff.value;
      break;
    case 'morale':
      break; // 士気は縦切りでは状態に持たない
    case 'relation_remove':
      state.relations = state.relations.filter(
        (r) => !(sameSet(r.between, eff.between) && r.kind === eff.kind),
      );
      break;
    case 'relation_add':
      state.relations.push({ between: [...eff.between], kind: eff.kind });
      break;
    case 'quantity_set':
      state.quantities[eff.key].value = Number(eff.value);
      break;
    case 'quantity_delta':
      state.quantities[eff.key].value = Number(state.quantities[eff.key].value) + Number(eff.delta);
      break;
    default:
      throw new Error(`unknown effect type: ${(eff as { type: string }).type}`);
  }
}

type GenericEffect = NonNullable<GenericTemplate['effects']>[number];

export function applyGenericEffect(state: SimState, eff: GenericEffect): void {
  if (!ALLOWED_GENERIC_EFFECT_TYPES.includes(eff.type)) {
    throw new IsolationError(`generic event effect type '${eff.type}' violates isolation rule`);
  }
  state.generic_state ??= { flags: {}, counters: {}, notes: [] };
  const gs = state.generic_state;
  if (eff.type === 'generic_flag') gs.flags[eff.flag!] = eff.value;
  else if (eff.type === 'generic_counter') gs.counters[eff.key!] = (gs.counters[eff.key!] ?? 0) + (eff.delta ?? 1);
  else gs.notes.push(eff.text!);
}

export const monthIndex = (year: number, month?: number | null) => year * 12 + (month || 1);

export function historicalValueAt(series: NonNullable<Quantity['historical_series']>, idx: number): number {
  const pts = series
    .map((p) => [monthIndex(p.year, p.month), Number(p.value)] as const)
    .sort((a, b) => a[0] - b[0]);
  if (idx <= pts[0][0]) return pts[0][1];
  if (idx >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    if (x0 <= idx && idx <= x1) {
      if (x1 === x0) return y1;
      return y0 + ((y1 - y0) * (idx - x0)) / (x1 - x0);
    }
  }
  return pts[pts.length - 1][1];
}

interface Item {
  type?: string; key?: string; faction?: string; region?: string; person?: string;
  new_head?: string; between?: string[];
}

function entitiesFromItem(state: SimState, item: Item, entities: Set<string>, qkeys: Set<string>) {
  if (item.key !== undefined && (item.type === 'quantity_set' || item.type === 'quantity_delta')) {
    qkeys.add(item.key);
    const q = state.quantities?.[item.key];
    if (q) entities.add(q.entity || item.key.split('.')[0]);
  }
  if (item.faction !== undefined) entities.add(item.faction);
  if (item.region !== undefined) {
    entities.add(item.region);
    const r = state.regions?.[item.region];
    if (r && r.controller !== undefined) entities.add(r.controller);
  }
  for (const pid of [item.person, item.new_head]) {
    if (pid === undefined) continue;
    entities.add(pid);
    const p = state.persons?.[pid];
    if (p && p.faction !== undefined) entities.add(p.faction);
  }
  item.between?.forEach((x) => entities.add(x));
}

function entitiesFromEvent(state: SimState, ev: { preconditions?: Condition[]; effects?: Effect[] }) {
  const entities = new Set<string>();
  const qkeys = new Set<string>();
  for (const item of [...(ev.preconditions ?? []), ...(ev.effects ?? [])]) {
    entitiesFromItem(state, item as Item, entities, qkeys);
  }
  return { entities, qkeys };
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function sortedRelations(state: SimState): Relation[] {
  return (state.relations ?? [])
    .map((r) => ({ between: [...r.between].sort(), kind: r.kind }))
    .sort((a, b) => {
      for (let i = 0; i < Math.min(a.between.length, b.between.length); i++) {
        const c = cmp(a.between[i], b.between[i]);
        if (c) return c;
      }
      return a.between.length - b.between.length || cmp(a.kind, b.kind);
    });
}

interface Slot {
  actor_a?: string; actor_b?: string; actors: string[]; relation: Relation | null; region: string | null;
}

function matchTemplate(state: SimState, tpl: GenericTemplate): Slot[] {
  const conds = tpl.conditions ?? [];
  if (conds.length === 0) return [{ actors: [], relation: null, region: null }];
  let candidates: Slot[] | null = null;
  for (const cond of conds) {
    if (cond.type === 'relation') {
      const matches: Slot[] = sortedRelations(state)
        .filter((r) => r.kind === cond.kind)
        .map((r) => ({
          actor_a: r.between[0], actor_b: r.between[1], actors: r.between,
          relation: { between: r.between, kind: r.kind }, region: null,
        }));
      if (candidates === null) candidates = matches;
      else {
        const pairs = new Set(matches.map((m) => m.actors.join('|')));
        candidates = candidates.filter((c) => pairs.has(c.actors.join('|')));
      }
    } else if (cond.type === 'region_controlled') {
      const matches: Slot[] = [];
      for (const rid of Object.keys(state.regions ?? {}).sort()) {
        const ctrl = state.regions[rid].controller;
        if (ctrl && state.factions?.[ctrl]?.exists) {
          matches.push({ actor_a: ctrl, actor_b: '', actors: [ctrl], relation: null, region: rid });
        }
      }
      if (candidates === null) candidates = matches;
      else {
        const valid = new Set(matches.map((m) => m.actor_a!));
        candidates = candidates.filter((c) => c.actors.some((a) => valid.has(a)));
      }
    } else if (cond.type === 'faction_exists') {
      const fid = cond.faction!;
      if (!state.factions?.[fid]?.exists) return [];
      candidates ??= [{ actor_a: fid, actor_b: '', actors: [fid], relation: null, region: null }];
    } else {
      throw new Error(`unknown generic template condition type: ${cond.type}`);
    }
  }
  return candidates ?? [];
}

function findContextRelation(state: SimState, ev: HistoricalEvent): Relation | null {
  const { entities } = entitiesFromEvent(state, ev);
  const factions = new Set([...entities].filter((e) => e in (state.factions ?? {})));
  const rels = sortedRelations(state);
  return (
    rels.find((r) => r.between.every((x) => factions.has(x))) ??
    rels.find((r) => r.between.some((x) => factions.has(x))) ??
    null
  );
}

export interface EngineOptions {
  worldSeed?: number;
  amplitude?: number;
  genericTemplates?: GenericTemplate[];
  rngSeed?: number;
  pullbackRates?: number | Partial<Record<Layer, number>> | null;
  /** 年代記へ1件積んだ直後に呼ぶ（UI のステップ記録用） */
  onEntry?: (entry: ChronicleEntry, entryIndex: number, monthIdx: number) => void;
  /** 月次ループの引き戻しフェーズ完了直後に呼ぶ */
  onMonthEnd?: (monthIdx: number) => void;
}

export class Engine {
  state: SimState;
  events: HistoricalEvent[];
  chronicle: ChronicleEntry[] = [];
  diagnosticsByIndex: Record<number, EventDiagnostic> = {};
  taintedQuantities = new Set<string>();
  taintedEntities = new Set<string>();
  private worldSeed: number;
  private rngSeed: number;
  private amplitude: number;
  private templates: GenericTemplate[];
  private pullbackRates: Record<string, number>;
  private rollCounter = new Map<string, number>();
  private genericRollCounter = new Map<string, number>();
  private interventions: [number | null, Effect][] = [];

  constructor(initialState: unknown, events: HistoricalEvent[], private options: EngineOptions = {}) {
    this.state = structuredClone(initialState) as SimState;
    this.state.generic_state ??= { flags: {}, counters: {}, notes: [] };
    this.events = [...events].sort((a, b) => a.order - b.order);
    this.worldSeed = options.worldSeed ?? 0;
    this.rngSeed = options.rngSeed ?? 0;
    this.amplitude = options.amplitude ?? 0;
    this.templates = structuredClone(options.genericTemplates ?? []).sort((a, b) => cmp(a.id, b.id));
    for (const tpl of this.templates) {
      for (const eff of tpl.effects ?? []) {
        if (!ALLOWED_GENERIC_EFFECT_TYPES.includes(eff.type)) {
          throw new IsolationError(`generic template '${tpl.id}' effect type '${eff.type}' violates isolation rule`);
        }
      }
    }
    const rates = options.pullbackRates;
    if (rates === null || rates === undefined) this.pullbackRates = { ...DEFAULT_PULLBACK_RATES };
    else if (typeof rates === 'number') this.pullbackRates = { L0: rates, L1: rates, L2: rates, L3: rates };
    else this.pullbackRates = { ...DEFAULT_PULLBACK_RATES, ...rates };
  }

  private nextRoll(counter: Map<string, number>, seed: number, key: string) {
    const n = counter.get(key) ?? 0;
    counter.set(key, n + 1);
    return keyedRoll(seed, key, n);
  }

  private record(entry: ChronicleEntry, idx: number) {
    this.chronicle.push(entry);
    this.options.onEntry?.(entry, this.chronicle.length - 1, idx);
  }

  private taintFromEffect(eff: Effect) {
    entitiesFromItem(this.state, eff as Item, this.taintedEntities, this.taintedQuantities);
  }

  private taintFromEvent(ev: { preconditions?: Condition[]; effects?: Effect[] }) {
    const { entities, qkeys } = entitiesFromEvent(this.state, ev);
    entities.forEach((e) => this.taintedEntities.add(e));
    qkeys.forEach((q) => this.taintedQuantities.add(q));
  }

  intervene(effect: Effect, at?: [number, number]) {
    this.interventions.push([at ? monthIndex(...at) : null, effect]);
  }

  run(start?: [number, number], end?: [number, number]): ChronicleEntry[] {
    const period = (this.state.period ?? {}) as { start?: [number, number]; end?: [number, number] };
    const lo = monthIndex(...(start ?? period.start ?? [1560, 5]));
    const hi = monthIndex(...(end ?? period.end ?? [1562, 12]));
    this.rollCounter = new Map();
    this.genericRollCounter = new Map();
    const byMonth = new Map<number, HistoricalEvent[]>();
    let prev = lo;
    for (const ev of this.events) {
      const d = ev.date;
      const earliest = monthIndex(d.year, d.precision === 'month' || d.month ? d.month : 1);
      const latest = monthIndex(d.year, (d.precision === 'day' || d.precision === 'month') && d.month ? d.month : 12);
      const idx = Math.max(earliest, prev);
      if (idx > latest || idx > hi) {
        this.record({ kind: 'out_of_range', event_id: ev.id, title: ev.title }, lo);
        continue;
      }
      prev = idx;
      byMonth.set(idx, [...(byMonth.get(idx) ?? []), ev]);
    }
    for (let idx = lo; idx <= hi; idx++) {
      for (const [ivIdx, eff] of this.interventions) {
        if ((ivIdx === null && idx === lo) || ivIdx === idx) {
          this.taintFromEffect(eff);
          applyEffect(this.state, eff);
          this.taintFromEffect(eff);
          this.record({ kind: 'intervention', month_index: idx, effect: eff }, idx);
        }
      }
      const monthEvents = byMonth.get(idx) ?? [];
      const vanished: HistoricalEvent[] = [];
      for (const ev of monthEvents) {
        if (this.fire(ev, idx) === 'vanished') vanished.push(ev);
      }
      this.generateGeneric(idx, vanished, monthEvents.length > 0);
      this.pullbackQuantities(idx);
      this.options.onMonthEnd?.(idx);
    }
    return this.chronicle;
  }

  private tryFallbacks(ev: HistoricalEvent, entry: ChronicleEntry, idx: number): boolean {
    for (const fb of ev.fallbacks ?? []) {
      if (!FICTION_LEVELS.has(fb.fiction_level ?? '')) {
        throw new Error(`invalid or missing fiction_level '${fb.fiction_level}' in fallback '${fb.id}'`);
      }
      if (!fb.fiction_note) throw new Error(`missing fiction_note in fallback '${fb.id}'`);
      const hard = (fb.preconditions ?? []).filter((c) => c.hard ?? true);
      if (!hard.every((c) => check(this.state, c))) continue;
      this.taintFromEvent(ev);
      this.taintFromEvent(fb);
      (fb.effects ?? []).forEach((eff) => applyEffect(this.state, eff));
      Object.assign(entry, {
        outcome: 'fallback', fallback_id: fb.id, fallback_title: fb.title,
        fiction_level: fb.fiction_level, fiction_note: fb.fiction_note,
      });
      this.record(entry, idx);
      return true;
    }
    return false;
  }

  fire(ev: HistoricalEvent, idx: number): Outcome {
    const failedHard = ev.preconditions.filter((c) => (c.hard ?? true) && !check(this.state, c));
    const failedFactors = ev.preconditions.filter((c) => !(c.hard ?? true) && !check(this.state, c));
    const entry: ChronicleEntry = {
      kind: 'event', month_index: idx, event_id: ev.id, title: ev.title, factor_off: failedFactors.length,
    };
    this.diagnosticsByIndex[this.chronicle.length] = { failedHard, failedFactors };
    if (failedHard.length > 0) {
      if (this.tryFallbacks(ev, entry, idx)) return 'fallback';
      this.taintFromEvent(ev);
      entry.outcome = 'vanished';
      this.record(entry, idx);
      return 'vanished';
    }
    if (ev.judgement && this.amplitude > 0) {
      const band = BAND[ev.judgement.margin ?? 'normal'];
      const threshold = Math.floor((this.amplitude * band) / 1000) + FACTOR_BONUS * failedFactors.length;
      if (this.nextRoll(this.rollCounter, this.worldSeed, ev.id) < Math.min(threshold, 900)) {
        this.taintFromEvent(ev);
        entry.outcome = 'reversed';
        this.record(entry, idx);
        return 'reversed';
      }
    }
    ev.effects.forEach((eff) => applyEffect(this.state, eff));
    entry.outcome = 'fired';
    this.record(entry, idx);
    return 'fired';
  }

  private genericRoll(key: string) {
    return this.nextRoll(this.genericRollCounter, this.rngSeed, key);
  }

  private generateGeneric(idx: number, vanished: HistoricalEvent[], hadHistorical: boolean) {
    if (this.templates.length === 0) return;
    if (vanished.length > 0) {
      vanished.forEach((ev) => this.emitOneGeneric(idx, ev));
      return;
    }
    if (!hadHistorical && this.genericRoll(`blank:${idx}`) < GENERIC_BLANK_MONTH_CHANCE) {
      this.emitOneGeneric(idx, null);
    }
  }

  private emitOneGeneric(idx: number, vanishedEv: HistoricalEvent | null) {
    const eligible = this.templates
      .map((tpl) => ({ tpl, matches: matchTemplate(this.state, tpl) }))
      .filter((e) => e.matches.length > 0);
    if (eligible.length === 0) return;
    const { tpl, matches } = eligible[this.genericRoll(`tpl:${idx}`) % eligible.length];
    if (tpl.fiction_level != null && !FICTION_LEVELS.has(tpl.fiction_level)) {
      throw new Error(`invalid fiction_level '${tpl.fiction_level}' in template '${tpl.id}'`);
    }
    const slot = matches[this.genericRoll(`slot:${idx}:${tpl.id}`) % matches.length];
    (tpl.effects ?? []).forEach((eff) => applyGenericEffect(this.state, eff));
    const relation = (vanishedEv ? findContextRelation(this.state, vanishedEv) : null) ?? slot.relation;
    const values: Record<string, string> = {
      actor_a: slot.actor_a ?? '', actor_b: slot.actor_b ?? '', region: slot.region ?? '',
    };
    this.record({
      kind: 'generic',
      month_index: idx,
      template_id: tpl.id,
      type: tpl.type,
      title: tpl.title_template.replace(/\{(\w+)\}/g, (_, k: string) => values[k]),
      actors: slot.actors,
      region: slot.region,
      context: { vanished_event_id: vanishedEv?.id ?? null, relation },
      fiction_level: tpl.fiction_level ?? null,
      fiction_note: tpl.fiction_note ?? null,
    }, idx);
  }

  private pullbackQuantities(idx: number) {
    const quantities = this.state.quantities;
    if (!quantities) return;
    for (const key of Object.keys(quantities).sort()) {
      const q = quantities[key];
      const entity = q.entity || key.split('.')[0];
      if (this.taintedQuantities.has(key) || this.taintedEntities.has(entity)) continue;
      if (!q.historical_series?.length) continue;
      const rate = this.pullbackRates[q.layer ?? 'L2'] ?? 0;
      if (rate === 0) continue;
      const cur = Number(q.value);
      q.value = cur + (historicalValueAt(q.historical_series, idx) - cur) * rate;
    }
  }
}
