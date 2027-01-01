/** 月末状態と年代記だけで行う背骨の採点。世界の実行と照合は observe.ts に置く。 */
import data from '@data/national/spine.json';
import { monthIndex } from '../engine/incident/lineage.ts';

type Transfer = { region: string; from: string; to: string };
type Item = {
  id: string; label: string; required: boolean; anchor: string[]; after?: string;
} & (
  | { kind: 'event'; params: { target: string; region: string; attacker: string; defender: string; fact?: string;
      outcome?: 'attacker_victory' | 'defender_victory' };
      exact_window: string[]; observation_window: string[] }
  | ({ tolerance_months: number } & (
    | { kind: 'region_transition' | 'independence'; params: Transfer }
    | { kind: 'region_hold'; params: { holders: Record<string, string> } }
    | { kind: 'relation_turn'; params: { pair: string[] } }
    | { kind: 'head_change'; params: { faction: string; person: string } }
    | { kind: 'person_alive'; params: { person: string } }
    | { kind: 'faction_extinct'; params: { faction: string } }
    | { kind: 'relation_improve'; params: { pair: string[]; goal: 'alliance' | 'peace' } }
    | { kind: 'uprising'; params: { region: string; faction?: string } }
    | { kind: 'person_death'; params: { person: string } }
  ))
);

export interface Incident {
  incident_id: string;
  month_index: number;
  kind: string;
  region_id: string | null;
  roles: Record<string, string | string[] | null>;
  outcome: Record<string, unknown>;
  causal_links: string[];
}

export interface SpineObservation {
  first: number;
  last: number;
  controller(region: string, m: number): string | null;
  head(faction: string, m: number): string | null;
  factionExists(faction: string, m: number): boolean;
  alive(person: string, m: number): boolean;
  relation(a: string, b: string, m: number): string | null;
  chronicle: Incident[];
  trace(id: string): { month: number; incident_ids: string[]; scheduled_dependency: boolean } | null;
  /** 観測口なしは機構未実装、null は観測期間中の発生なし。 */
  uprising?(region: string, faction?: string): {
    month: number; incident_ids: string[]; reason?: string; scheduled_dependency?: boolean;
  } | null;
  referenceFact(id: string): boolean;
  /** 結果を直接指定した入力 ID を事件 ID で引く。没月指定のない全国版では空。 */
  specifiedInputs?: Record<string, string>;
}

type Span = [number, number];
type Signal = {
  code: 'N1' | 'N2a' | 'N2b' | 'N3a' | 'N3b';
  month: number; region: string | null; faction: string | null; reason: string;
};
type Reason = { month: number; reason: string };
export interface Row {
  id: string; label: string; required: boolean; kind: Item['kind'];
  anchor: Span; window: Span; observation: Span | null;
  month: number | null; succession: number | null; offset: number | null; inWindow: boolean | null;
  status: '合格（発生）' | '入力による一致' | '不合格' | '測れない' | '打ち切り未達';
  fdm: number | null;
  reasons: Reason[]; notes: string[]; inputs: string[]; signals: Signal[];
}

function span(labels: string[]): Span {
  const [start, end] = labels.map(label => {
    const [y, m] = label.split('-').map(Number);
    return monthIndex(y, m);
  });
  return [start, end];
}

export function windows(item: Item) {
  const anchor = span(item.anchor);
  const window: Span = item.kind === 'event' ? span(item.exact_window)
    : [anchor[0] - item.tolerance_months, anchor[1] + item.tolerance_months];
  return { anchor, window, observation: item.kind === 'event' ? span(item.observation_window) : null };
}

const contains = ([a, b]: Span, m: number) => a <= m && m <= b;
// 背骨の合否は spine.json の period_end までの観測で決める。実行期間を延ばしても項目の意味は変えない（#448）。
const scoringEnd = span([data.meta.period_end, data.meta.period_end])[1];
const { allowed, repeat }: { allowed: Record<string, string[]>; repeat: typeof data.negative_signals.repeat } = data.negative_signals;
const launches = (o: SpineObservation, region: string) =>
  o.chronicle.filter(i => i.kind === 'invasion_launched' && i.region_id === region);

function regionSignals(o: SpineObservation, region: string): Signal[] {
  const signals: Signal[] = [];
  const returns: Signal[] = [];
  const holders = allowed[region];
  let previous = o.controller(region, o.first - 1);
  let beforePrevious: string | null | undefined;
  for (let month = o.first; month <= o.last; month++) {
    const faction = o.controller(region, month);
    if (previous === faction) continue;
    const change = { month, region, faction, reason: `${previous ?? '無支配'}→${faction ?? '無支配'}` };
    if (!faction || !holders.includes(faction)) signals.push({ code: 'N1', ...change });
    if (faction === beforePrevious) returns.push({ code: 'N3b', ...change });
    beforePrevious = previous;
    previous = faction;
  }
  if (returns.length >= repeat.returns) signals.push(...returns);

  const attacks = new Map<string, number[]>();
  for (const i of launches(o, region)) {
    const attacker = i.roles.attacker;
    if (typeof attacker !== 'string') continue;
    if (!attacks.has(attacker)) attacks.set(attacker, []);
    attacks.get(attacker)!.push(i.month_index);
  }
  for (const [faction, months] of attacks) {
    let mergedEnd = -Infinity;
    for (const month of months) {
      const end = Math.min(month + repeat.window_months - 1, o.last);
      if (months.filter(m => month <= m && m <= end).length < repeat.launches) continue;
      let streak = 0;
      for (let m = month; m <= end && streak < repeat.hold_months; m++) {
        streak = o.controller(region, m) === faction ? streak + 1 : 0;
      }
      if (streak >= repeat.hold_months) continue;
      if (month > mergedEnd) signals.push({ code: 'N3a', month, region, faction, reason: '同一地域への再侵攻' });
      mergedEnd = end; // 重なる該当窓は連鎖の末尾まで延長
    }
  }
  return signals;
}

function conquest(i: Incident, { region, to }: Transfer) {
  return i.region_id === region && (
    (i.kind === 'control_changed' && i.roles.attacker === to)
    || (i.kind === 'vassal_independence' && i.roles.faction === to)
    || (i.kind === 'infiltration_completed' && i.roles.actor === to));
}

function inputEvidence(o: SpineObservation, ids: string[]) {
  if (ids.length === 0) return [];
  const byId = new Map(o.chronicle.map(i => [i.incident_id, i]));
  const evidence = new Set<string>();
  const seen = new Set<string>();
  const queue = [...ids];
  while (queue.length) {
    const id = queue.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const i = byId.get(id);
    if (!i) continue;
    if (ids.includes(id) && o.specifiedInputs?.[id]) evidence.add(`指定 ${o.specifiedInputs[id]} → ${id}`);
    if (i.kind === 'intervention' || i.outcome.reason === 'intervention') evidence.add(`介入 ${id}`);
    if ((i.kind === 'relation_changed' || i.kind === 'alliance_formed') && i.outcome.scheduled != null) {
      evidence.add(`予定 ${i.outcome.scheduled}`);
    }
    queue.push(...i.causal_links);
  }
  return [...evidence];
}

// 史実からのずれと確定違反を分ける。許容幅内のずれも、別の理由で落ちたときの FDM 候補になる。
class Evidence {
  month: number | null = null;
  succession: number | null = null;
  failed = false;
  unknown = false;
  reasons: Reason[] = [];
  notes: string[] = [];
  signals: Signal[] = [];
  ids: string[] = [];
  inputs: string[] = [];

  fail(month: number, reason: string) {
    this.failed = true;
    this.reasons.push({ month, reason });
  }

  use(i: Incident) {
    this.ids.push(i.incident_id);
  }
}

function transfer(o: SpineObservation, e: Evidence, item: Extract<Item, { params: Transfer }>, anchor: Span) {
  const { region, from, to } = item.params;
  const independent = item.kind === 'independence';
  let diverged = false;
  let lost = false;
  for (let m = o.first; m <= o.last; m++) {
    const previous = o.controller(region, m - 1);
    const holder = o.controller(region, m);
    const relation = independent ? o.relation(from, to, m) : null;
    const matches = holder === to && (independent ? relation !== 'subordinate' : previous === from);
    const allowed = independent ? m <= anchor[1] || matches
      : (m <= anchor[1] && holder === from) || (m >= anchor[0] && holder === to);
    if (!allowed && !diverged) {
      e.reasons.push({ month: m, reason: '史実の支配条件から乖離' });
      diverged = true;
    }
    if (e.month === null && matches) {
      e.month = m;
      const cause = o.chronicle.find(i => i.month_index === m && conquest(i, item.params));
      if (cause) e.use(cause);
      else if (!independent) {
        e.signals.push({ code: 'N2a', month: m, region, faction: to, reason: '制圧の根拠なし' });
      }
      if (independent && o.relation(from, to, m - 1) === 'subordinate') {
        const change = relationChange(o, from, to, m, relation);
        if (change) e.use(change);
      }
    } else if (e.month !== null && !lost && (independent ? holder === from : holder !== to)) {
      e.fail(m, independent ? '今川が奪還' : '保持の喪失');
      lost = true;
    } else if (!independent && e.month === null && holder === to && previous !== to) {
      e.fail(m, '直接でない移行');
    }
  }
}

function relationChange(o: SpineObservation, a: string, b: string, m: number, relation: string | null) {
  return o.chronicle.slice().reverse().find(i => i.month_index === m && Array.isArray(i.roles.factions)
    && i.roles.factions.includes(a) && i.roles.factions.includes(b)
    && (i.kind === 'intervention' || (relation === 'alliance' && i.kind === 'alliance_formed')
      || (i.kind === 'relation_changed' && i.outcome.relation === relation)));
}

const relationTier = (r: string | null): number | null =>
  r === 'war' || r === 'hostile' ? 0
  : r === null ? 1
  : r === 'truce' ? 2
  : r === 'alliance' ? 3
  : null;

function improved(prev: string | null, curr: string | null, goal: 'alliance' | 'peace'): boolean {
  if (goal === 'alliance') return curr === 'alliance' && prev !== 'alliance';
  const before = relationTier(prev);
  const after = relationTier(curr);
  return before !== null && after !== null && after > before;
}

function relationImprove(o: SpineObservation, e: Evidence,
  { pair: [a, b], goal }: Extract<Item, { kind: 'relation_improve' }>['params'], start: number | null) {
  const initial = o.relation(a, b, o.first - 1);
  e.notes.push(`初期は ${initial ?? '関係なし'}。${goal === 'alliance' ? '同盟成立' : '関係の好転'}で判定`);
  if (start === null) return;
  for (let m = Math.max(o.first, start); m <= o.last; m++) {
    const prev = o.relation(a, b, m - 1);
    const curr = o.relation(a, b, m);
    if (!improved(prev, curr, goal)) continue;
    e.month = m;
    e.notes.push(`${prev ?? '関係なし'}→${curr ?? '関係なし'}`);
    const cause = relationChange(o, a, b, m, curr);
    if (cause) e.use(cause);
    return;
  }
}

function factionExtinct(o: SpineObservation, e: Evidence, faction: string) {
  const extinct = o.chronicle.find(i =>
    ((i.kind === 'faction_extinct' || i.kind === 'faction_dispersed') && i.roles.faction === faction)
    || (i.kind === 'house_absorbed' && i.roles.defender === faction));
  if (extinct) {
    e.month = extinct.month_index;
    e.use(extinct);
    e.notes.push(`断絶（${extinct.kind}）`);
    return;
  }
  for (let m = o.first; m <= o.last; m++) {
    if (!o.factionExists(faction, m)) {
      e.unknown = true;
      e.notes.push('断絶記録なし');
      return;
    }
  }
}

function uprising(o: SpineObservation, e: Evidence, region: string, faction?: string) {
  if (!o.uprising) {
    e.unknown = true;
    e.notes.push('一揆機構未実装');
    return;
  }
  const hit = o.uprising(region, faction);
  if (!hit) return;
  e.month = hit.month;
  e.ids.push(...hit.incident_ids);
  if (hit.scheduled_dependency) e.inputs.push(`予定依存 ${region}`);
  if (hit.reason) e.notes.push(`一揆（${hit.reason}）`);
}

function hostility(o: SpineObservation, e: Evidence, [a, b]: string[]) {
  e.notes.push(o.relation(a, b, o.first - 1) === 'alliance'
    ? '初期は同盟。最初の敵対で判定' : '初期同盟がないため最初の敵対で判定');
  const conflict = o.chronicle.find(i => ['battle', 'control_changed'].includes(i.kind)
    && ((i.roles.attacker === a && i.roles.defender === b) || (i.roles.attacker === b && i.roles.defender === a)));
  for (let m = o.first; m <= o.last; m++) {
    const r = o.relation(a, b, m);
    if (r === 'war' || r === 'hostile') {
      e.month = m;
      const change = relationChange(o, a, b, m, r);
      if (change) e.use(change);
    }
    if (conflict?.month_index === m) {
      e.month = m;
      e.use(conflict);
    }
    if (e.month !== null) break;
  }
}

function headChange(o: SpineObservation, e: Evidence, faction: string, person: string) {
  const death = o.chronicle.find(i => i.kind === 'person_died' && i.roles.person === person);
  const end = death?.month_index ?? o.last;
  const abdication = o.chronicle.find(i => i.kind === 'abdication' && i.roles.faction === faction
    && i.roles.predecessor === person);
  e.month = death?.month_index ?? null;
  for (let m = o.first; m <= end; m++) {
    const extinct = !o.factionExists(faction, m);
    if (extinct || abdication?.month_index === m || (o.alive(person, m) && o.head(faction, m) !== person)) {
      e.signals.push({ code: 'N2b', month: m, region: null, faction, reason: extinct ? '勢力断絶' : '生前退任' });
      return;
    }
    if (!o.alive(person, m) && !death) {
      e.unknown = true;
      e.notes.push('死亡記録なし');
      return;
    }
  }
  if (!death) return;
  e.use(death);
  e.notes.push(`死亡（${death.outcome.reason}）`);
  const records = o.chronicle.filter(i => i.roles.faction === faction && i.month_index >= death.month_index);
  const regency = records.find(i => ['succession_pending_birth', 'succession_unknown'].includes(i.kind)
    && i.roles.predecessor === person && i.causal_links.includes(death.incident_id));
  const heir = records.find(i => i.kind === 'succession' && i.roles.successor && i.roles.successor !== person
    && ((i.roles.predecessor === person && i.causal_links.includes(death.incident_id))
      || (regency && i.roles.predecessor === null && i.causal_links.includes(regency.incident_id))));
  for (let m = death.month_index; m <= o.last; m++) {
    if (!o.factionExists(faction, m)) {
      e.signals.push({ code: 'N2b', month: m, region: null, faction, reason: '継承前に断絶' });
      return;
    }
    const head = o.head(faction, m);
    if (heir?.month_index === m && head === heir.roles.successor) {
      e.succession = m;
      e.use(heir);
      return;
    }
    if (head !== null && head !== person) {
      e.fail(m, '死亡と因果のない就任');
      return;
    }
  }
  e.fail(death.month_index, '期末まで継承なし');
}

function personDeath(o: SpineObservation, e: Evidence, person: string) {
  const death = o.chronicle.find(i => i.kind === 'person_died' && i.roles.person === person);
  if (!death) {
    for (let m = o.first; m <= o.last; m++) {
      if (!o.alive(person, m)) {
        e.unknown = true;
        e.notes.push('死亡記録なし');
        return;
      }
    }
    return;
  }
  e.month = death.month_index;
  e.use(death);
  e.notes.push(`死亡（${death.outcome.reason}）`);
}

function battle(o: SpineObservation, e: Evidence, item: Extract<Item, { kind: 'event' }>) {
  const { target, fact, region, attacker, defender, outcome } = item.params;
  const trace = o.trace(target);
  const exact = span(item.exact_window);
  const observation = span(item.observation_window);
  const factOK = !fact || o.referenceFact(fact);
  if (trace) {
    e.month = trace.month;
    e.ids.push(...trace.incident_ids);
    if (trace.scheduled_dependency) e.inputs.push(`予定依存 ${target}`);
    if (contains(exact, trace.month) && factOK) return;
  }
  const candidates = o.chronicle.filter(i => i.kind === 'battle' && contains(observation, i.month_index)
    && i.region_id === region && i.roles.attacker === attacker && i.roles.defender === defender);
  for (const i of candidates) {
    const reason = !contains(exact, i.month_index) ? 'exact 窓外'
      : !factOK ? (fact === 'yoshimoto_died_in_owari_battle' ? '義元の戦死なし' : '参照条件未達')
      : outcome && i.outcome.battle_outcome !== outcome ? '勝敗不一致' : 'exact 条件不足';
    e.fail(i.month_index, `候補（${reason}）`);
  }
  if (!candidates.length) e.notes.push('観測窓に候補なし');
  e.fail(Math.min(exact[1] + 1, o.last), 'exact・参照条件未達');
}

function scoreItem(o: SpineObservation, item: Item, previous: Row[], invasions: Record<string, number>): Row {
  const { id, label, required, kind } = item;
  const { anchor, window, observation } = windows(item);
  const e = new Evidence();
  const before = item.after ? previous.find(r => r.id === item.after)! : undefined;
  switch (item.kind) {
    case 'faction_extinct':
      factionExtinct(o, e, item.params.faction);
      break;
    case 'relation_improve':
      relationImprove(o, e, item.params, before ? before.month : o.first);
      break;
    case 'uprising':
      uprising(o, e, item.params.region, item.params.faction);
      break;
    case 'event':
      battle(o, e, item);
      break;
    case 'region_hold':
      for (const [region, holder] of Object.entries(item.params.holders)) {
        invasions[region] = launches(o, region).length;
        e.signals.push(...regionSignals(o, region));
        for (let m = o.first; m <= o.last; m++) {
          if (o.controller(region, m) !== holder) {
            e.fail(m, `${region} の保持を喪失`);
            break;
          }
        }
      }
      break;
    case 'independence':
    case 'region_transition':
      e.signals.push(...regionSignals(o, item.params.region));
      transfer(o, e, item, anchor);
      break;
    case 'relation_turn':
      hostility(o, e, item.params.pair);
      break;
    case 'head_change':
      headChange(o, e, item.params.faction, item.params.person);
      break;
    case 'person_alive': {
      const person = item.params.person;
      if (o.alive(person, o.last)) {
        e.month = o.last;
      } else {
        let d = o.first;
        while (d <= o.last && o.alive(person, d)) d++;
        e.fail(d, '期末まで生存せず');
      }
      break;
    }
    case 'person_death':
      personDeath(o, e, item.params.person);
      break;
  }

  for (const s of e.signals) {
    if (!s.code.startsWith('N3')) e.fail(s.month, `${s.code} ${s.reason}`);
  }
  const { month, succession, signals, notes, reasons } = e;
  const offset = month === null ? null : month - Math.max(anchor[0], Math.min(month, anchor[1]));
  const inWindow = month === null ? null : contains(window, month);
  const missing = month === null && kind !== 'region_hold' && kind !== 'event';
  if (missing && !e.unknown && window[1] <= o.last) e.failed = true;
  if (inWindow === false) e.fail(month!, '窓外');
  if (kind !== 'event' && kind !== 'region_hold' && kind !== 'person_alive' && !e.unknown && (missing || offset !== 0)) {
    const early = month !== null && month < anchor[0];
    const limit = anchor[1] + 1 > o.last;
    const reason = early ? '史実より早い移行' : limit ? '観測限界' : missing ? '移行なし' : '史実より遅い移行';
    reasons.push({ month: early ? month : Math.min(anchor[1] + 1, o.last), reason });
  }
  if (before) {
    if (before.fdm !== null) e.fail(before.fdm, `前提不成立（${before.id}）`);
    if (before.status === '測れない') {
      e.unknown = true;
      notes.push('前提を測れない');
    }
    if (month !== null && before.month !== null && month < before.month) e.fail(month, '順序違反');
  }
  const inputs = [...e.inputs, ...inputEvidence(o, e.ids)];
  const status = e.failed ? '不合格' : e.unknown ? '測れない' : missing ? '打ち切り未達'
    : inputs.length ? '入力による一致' : '合格（発生）';
  reasons.sort((a, b) => a.month - b.month);
  const fdm = status === '不合格' || status === '打ち切り未達' ? reasons[0].month : null;
  return { id, label, required, kind, anchor, window, observation, month, succession, offset, inWindow,
    status, fdm, reasons, notes, inputs, signals };
}

export function score(observation: SpineObservation) {
  // 同月内の因果順を保ったまま、最初の事件と反復窓を月順に調べる。
  const last = Math.min(observation.last, scoringEnd);
  const o = { ...observation, last, chronicle: observation.chronicle.filter(i => i.month_index <= last)
    .sort((a, b) => a.month_index - b.month_index) };
  const rows: Row[] = [];
  const invasions: Record<string, number> = {};
  for (const item of data.items as Item[]) rows.push(scoreItem(o, item, rows, invasions));
  const count = (status: Row['status']) => rows.filter(r => r.status === status).length;
  const passed = rows.filter(r => r.status === '合格（発生）');
  const summary = {
    passed: passed.length, required: passed.filter(r => r.required).length, optional: passed.filter(r => !r.required).length,
    failed: count('不合格'), input: count('入力による一致'), truncated: count('打ち切り未達'), unknown: count('測れない'),
  };
  return { first: o.first, last: o.last, summary, rows, invasions };
}

export type Score = ReturnType<typeof score>;
