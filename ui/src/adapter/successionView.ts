/** 家督交替（生前譲渡・死去継承）のカットインの表示モデルと文面を作る純関数（React に依存しない）。 */
import type { WorldDef } from '../data/worldDef.ts';
import { isStub, type Incident, type State } from '../engine/incident/index.ts';
import { acceptedMatches } from '../engine/integration/compare.ts';
import { checkReferenceFacts, matchingAbdications, type Reference } from '../engine/integration/referenceFacts.ts';
import type { IntegrationResult } from '../engine/integration/runner.ts';
import { factionFullLabel, monthLabel, personLabel, REASON_LABELS } from '../engine/integration/text.ts';

type ReferenceBasis =
  | { type: 'window'; window: [number, number] }
  | { type: 'after'; refFactId: string; causeLabel: string };

/** この交替の事件そのものの照合。 */
export type EventMatch =
  | { type: 'named'; status: 'exact' | 'partial'; title: string }
  | { type: 'reference'; basis: ReferenceBasis }
  | { type: 'pending'; note: '競合' | '判定保留' }
  | { type: 'unrecorded' };

/** 交替した月の末の当主が照合データと違う。 */
export type MonthEndDivergence = {
  month: number; expectedHead: string; monthEndHead: string | null;
  window: [number, number]; sourceNote: string;
};

export type HistoryMatch = { event: EventMatch; monthEnd: MonthEndDivergence | null };

export type SuccessionCard = {
  key: string;
  month: number;
  kind: 'abdication' | 'death';
  faction: string; predecessor: string; successor: string;
  /** 前当主の復位（死去継承だけ） */
  restored: boolean;
  authority: {
    /** 交替時の実権者。死去継承は事件から確定できないので null */
    atChange: string | null;
    atMonthEnd: { type: 'holder'; person: string } | { type: 'none'; reason: 'regency' | 'extinct' };
  };
  context:
    | {
      kind: 'abdication'; predecessorAge: number | null; successorAge: number | null;
      successorMinor: boolean; precedent: boolean; load: number; limit: number;
    }
    | { kind: 'death'; reason: string; deathIncidentId: string };
  history: HistoryMatch;
};

type Run = Pick<IntegrationResult, 'chronicle' | 'namingReport' | 'timeline'>;
type World = Pick<WorldDef, 'world' | 'reference'>;

/** 事件 ID → 参照事実との一致。実行結果ごとに作り、別の実行結果へは持ち越さない（ID が同じでも別の事件を指し得る）。 */
const witnessCache = new WeakMap<Run, Map<string, ReferenceBasis>>();

function referenceWitnesses(run: Run, reference: Reference): Map<string, ReferenceBasis> {
  const cached = witnessCache.get(run);
  if (cached) return cached;
  const found = new Map<string, ReferenceBasis>();
  const at = (month: number) => run.timeline.getStateAtMonth(month);
  for (const fact of reference.reference_facts) {
    const { params } = fact;
    if (fact.check_type === 'abdication_with_authority') {
      for (const i of matchingAbdications(run.chronicle, params, at)) {
        found.set(i.incident_id, { type: 'window', window: params.window });
      }
    } else if (fact.check_type === 'succession_after_death') {
      const candidates = run.chronicle.filter((i) => i.kind === 'succession' && i.roles.faction === params.faction
        && i.roles.successor === params.successor);
      const cause = reference.reference_facts.find((f) => f.id === fact.ref);
      const causeLabel = cause?.check_type === 'death_from_battle'
        ? `${personLabel(at(run.timeline.through), cause.params.person)}の戦死に続く継承`
        : '先行する参照事実に続く継承';
      for (const candidate of candidates) {
        // ほかの候補を除いても事実が成り立てば、この事件が証拠
        const alone = run.chronicle.filter((i) => i === candidate || !candidates.includes(i));
        if (checkReferenceFacts(alone, reference, at)[fact.id]) {
          found.set(candidate.incident_id, { type: 'after', refFactId: fact.ref!, causeLabel });
        }
      }
    }
  }
  witnessCache.set(run, found);
  return found;
}

function eventMatch(run: Run, reference: Reference, id: string): EventMatch {
  for (const m of acceptedMatches(run.namingReport, id)) {
    if (m.status === 'exact' || m.status === 'partial') return { type: 'named', status: m.status, title: m.display_name! };
  }
  const basis = referenceWitnesses(run, reference).get(id);
  if (basis) return { type: 'reference', basis };
  const open = (run.namingReport?.matches ?? []).filter((m) =>
    (m.resolution_state === 'contested' || m.resolution_state === 'deferred')
    && (m.primary_incident_id === id || m.candidate_incident_ids.includes(id)));
  if (open.length) {
    return { type: 'pending', note: open.some((m) => m.resolution_state === 'contested') ? '競合' : '判定保留' };
  }
  return { type: 'unrecorded' };
}

/** 照合データが一致率の集計に含めると宣言した月末の当主項目とだけ比べる。 */
function monthEndDivergence(reference: Reference, state: State, faction: string, month: number): MonthEndDivergence | null {
  const f = state.factions[faction];
  const monthEndHead = f.exists && f.status === 'active' ? f.head : null;
  const item = reference.historical_series.find((s) => s.check_type === 'faction_head' && s.verified && s.scored_in_fitting
    && s.params.faction === faction && s.window[0] <= month && month <= s.window[1] && s.params.head !== monthEndHead);
  return item ? {
    month, expectedHead: item.params.head, monthEndHead,
    window: [item.window[0], item.window[1]], sourceNote: item.source_note,
  } : null;
}

const age = (state: State, person: string, month: number) => {
  const born = state.persons[person].birth_month;
  return born == null ? null : Math.floor((month - born) / 12);
};

/** 交替の種類ごとの文脈。対象外の事件は null。 */
function contextOf(incident: Incident, byId: Map<string, Incident>, state: State): SuccessionCard['context'] | null {
  const { predecessor, successor, faction } = incident.roles as Record<string, string | null>;
  if (!predecessor || !successor || !faction) return null;
  if (incident.kind === 'abdication') {
    const house = state.factions[faction].house;
    return {
      kind: 'abdication',
      predecessorAge: age(state, predecessor, incident.month_index),
      successorAge: age(state, successor, incident.month_index),
      successorMinor: !!state.persons[successor].minor,
      precedent: house != null && !!state.lineage?.houses?.[house]?.prior_split_authority,
      load: incident.outcome.load as number,
      limit: incident.outcome.limit as number,
    };
  }
  if (incident.kind !== 'succession') return null;
  const death = byId.get(incident.causal_links[0] as string);
  if (death?.kind !== 'person_died' || death.roles.person !== predecessor) return null;
  return { kind: 'death', reason: String(death.outcome.reason), deathIncidentId: death.incident_id };
}

/** その月の家督交替を年代記の順に返す。対象は初期データにある仮勢力以外の勢力。 */
export function successionCardsFor(run: Run, world: World, month: number): SuccessionCard[] {
  const events = run.chronicle.filter((i) => i.month_index === month
    && (i.kind === 'abdication' || i.kind === 'succession'));
  if (!events.length) return [];
  const byId = new Map(run.chronicle.map((i) => [i.incident_id, i]));
  const state = run.timeline.getStateAtMonth(month);
  return events.flatMap((incident): SuccessionCard[] => {
    const faction = incident.roles.faction as string;
    if (!Object.hasOwn(world.world.factions, faction) || isStub(state, faction)) return [];
    const context = contextOf(incident, byId, state);
    if (!context) return [];
    const predecessor = incident.roles.predecessor as string;
    const successor = incident.roles.successor as string;
    const f = state.factions[faction];
    const holder = f.exists ? f.de_facto_leader ?? f.head : null;
    return [{
      key: incident.incident_id,
      month,
      kind: context.kind,
      faction, predecessor, successor,
      // 継承事件は新当主を据えてから実権を消すので、差分に交替直前の実権者が残る
      restored: context.kind === 'death' && incident.state_diffs.some((d) =>
        d.path === `factions.${faction}.de_facto_leader` && d.before === successor && d.after === null),
      authority: {
        atChange: context.kind === 'abdication' ? predecessor : null,
        atMonthEnd: holder ? { type: 'holder', person: holder }
          : { type: 'none', reason: f.exists ? 'regency' : 'extinct' },
      },
      context,
      history: {
        event: eventMatch(run, world.reference, incident.incident_id),
        monthEnd: monthEndDivergence(world.reference, state, faction, month),
      },
    }];
  });
}

export function successionTitle(card: SuccessionCard, state: State): string {
  return `${factionFullLabel(card.faction, state)} ${card.kind === 'abdication' ? '家督譲渡' : '家督継承'}　`
    + `${personLabel(state, card.predecessor)} → ${personLabel(state, card.successor)}`;
}

export function authorityLines(card: SuccessionCard, state: State): string[] {
  const name = (id: string) => personLabel(state, id);
  const { atChange, atMonthEnd } = card.authority;
  const end = `${monthLabel(card.month)} 月末時点の実権者`;
  const lines = atChange ? [`交替時: 実権は前当主 ${name(atChange)}が保つ（実権者）`] : [];
  if (atMonthEnd.type === 'none') {
    const house = factionFullLabel(card.faction, state);
    const what = atMonthEnd.reason === 'extinct' ? `${house}は断絶した` : `${house}は後継が定まらず当主不在になった`;
    lines.push(`${end}: なし（この交替のあと、同じ月のうちに${what}）`);
  } else if (atChange) {
    if (atMonthEnd.person !== atChange) lines.push(`${end}: ${name(atMonthEnd.person)}`);
  } else {
    const note = atMonthEnd.person === card.successor ? '新当主本人' : `新当主 ${name(card.successor)} ではない`;
    lines.push(`${end}: ${name(atMonthEnd.person)}（${note}）`);
  }
  return lines;
}

export function contextLines(card: SuccessionCard, state: State): string[] {
  const name = (id: string) => personLabel(state, id);
  const c = card.context;
  if (c.kind === 'death') {
    return [
      `死因: ${REASON_LABELS[c.reason] ?? '死亡'}（前当主 ${name(card.predecessor)}）`,
      ...(card.restored ? ['前当主の復位'] : []),
    ];
  }
  const years = (n: number | null) => (n === null ? '生年不詳' : `${n}歳`);
  const house = factionFullLabel(card.faction, state);
  return [
    `当主 ${name(card.predecessor)}（${years(c.predecessorAge)}）から、`
      + `${c.successorMinor ? '未成年の' : ''}${name(card.successor)}（${years(c.successorAge)}）へ。`,
    c.precedent ? `${house}には、家督を譲っても実権を残した先例がある。`
      : `${house}には、家督を譲っても実権を残した先例がない。先例が無い家では、譲渡の圧力は限度まで届かない。`,
    `譲渡を促す圧力が、この月に限度に達した（圧力 ${c.load}／限度 ${c.limit}）。`,
    ...(!c.successorMinor && c.successorAge !== null ? ['この月の圧力の加算には、後継が成人している分の加速がかかった。'] : []),
  ];
}

/** 事件の照合の行。照合材料が無く、月末の不一致も無いときだけ「判定できません」と出す。 */
export function eventLine({ event, monthEnd }: HistoryMatch): string | null {
  switch (event.type) {
    case 'named':
      return `交替の事件: 史実のパターン「${event.title}」と${event.status === 'exact' ? '一致' : '部分一致'}`;
    case 'reference':
      return event.basis.type === 'window'
        ? `交替の事件: 史実の家督交替と一致（参照: ${event.basis.window.map(monthLabel).join('〜')} の窓）`
        : `交替の事件: 史実の継承と一致（参照: ${event.basis.causeLabel}。期間の記録なし）`;
    case 'pending':
      return `命名の照合: ${event.note}`;
    default:
      return monthEnd ? null : '史実の照合: 判定できません（この交替が史実にあったかは、照合データからは判定できません）';
  }
}

export function divergenceLines(card: SuccessionCard, state: State): { title: string; lines: string[] } | null {
  const d = card.history.monthEnd;
  if (!d) return null;
  const name = (id: string) => personLabel(state, id);
  const month = monthLabel(d.month);
  const actual = d.monthEndHead === null ? '当主はいません' : `当主は ${name(d.monthEndHead)} です`;
  return {
    title: `照合データと不一致（${month} 月末時点の当主）`,
    lines: [
      `根拠: 照合データの月末の照合項目（${d.window.map(monthLabel).join('〜')}）では`
        + `${factionFullLabel(card.faction, state)}の当主は${name(d.expectedHead)}ですが、この世界の ${month} 月末の${actual}。`,
      ...(d.monthEndHead !== null && d.monthEndHead !== card.successor
        ? [`この交替のあと、${month} 月末までに当主が${name(d.monthEndHead)}に替わっています。`] : []),
      `出典の注記: ${d.sourceNote}`,
    ],
  };
}

export type SuccessionCutIn = {
  type: 'succession'; key: string; month: number; card: SuccessionCard; index: number; total: number;
};

export function successionCutInsFor(run: Run, world: World, month: number): SuccessionCutIn[] {
  return successionCardsFor(run, world, month).map((card, i, all) =>
    ({ type: 'succession', key: card.key, month, card, index: i + 1, total: all.length }));
}
