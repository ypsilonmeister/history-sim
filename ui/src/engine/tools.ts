/** 手入れ道具4種の候補生成と行動力の純粋算出。効果は engine に実在する型だけを使う。 */
import { applyEffect } from './core';
import { EVENTS } from './pack';
import { MONTHS, runSimulation } from './timeline';
import type {
  Effect, Intervention, SimState, SimulationRun, ToolKind, WorldConfig,
} from './types';
import { monthLabel } from '../data/calendar';
import { FLAG_LABELS, factionName, kindLabel, regionName } from '../data/metadata';

export const AP_CAP = 6;

export const earned = (p: number) => Math.min(AP_CAP, 4 + Math.floor(Math.max(0, p) / 6));

/** どの適用月 p でも累計消費が earned(p) を超えないこと */
export function isLedgerValid(ivs: { monthPos: number }[]): boolean {
  for (let p = 0; p < MONTHS; p++) {
    if (ivs.filter((iv) => iv.monthPos <= p).length > earned(p)) return false;
  }
  return true;
}

export function canApplyTool(ivs: { monthPos: number }[], applyPos: number): boolean {
  if (applyPos < 0 || applyPos >= MONTHS) return false;
  return isLedgerValid([...ivs.filter((iv) => iv.monthPos <= applyPos), { monthPos: applyPos }]);
}

/** 最終月の月末では翌月がないので null */
export function defaultApplyPos(stepMonthPos: number): number | null {
  const p = stepMonthPos < 0 ? 0 : stepMonthPos + 1;
  return p >= MONTHS ? null : p;
}

export function actionPoints(ivs: { monthPos: number }[], stepMonthPos: number) {
  const applyPos = defaultApplyPos(stepMonthPos);
  const pos = applyPos ?? MONTHS - 1;
  const available = Math.max(0, earned(pos) - ivs.length);
  const future = ivs.filter((iv) => iv.monthPos > pos).length;
  const usable = applyPos !== null && canApplyTool(ivs, applyPos);
  let note = '';
  if (applyPos === null) note = '最終月です。巻き戻してから手入れしてください';
  else if (future > 0) note = `未来の予約 ${future} 件あり・再介入時は破棄して再計算`;
  else if (!usable) {
    if (pos < 6) note = `次の行動力回復: ${monthLabel(6)} (1560-11)`;
    else if (pos < 12) note = `次の行動力回復: ${monthLabel(12)} (1561-05)`;
    else note = '本シナリオの累計行動力上限（6 回）に達しました（既存の手入れを削除するか巻き戻すと再使用できます）';
  }
  return { applyPos, available, cap: earned(pos), usable, future, note };
}

/** 適用月より後の予約を破棄して追加する */
export function addIntervention(config: WorldConfig, iv: Intervention): WorldConfig {
  if (!canApplyTool(config.interventions, iv.monthPos)) throw new Error('行動力が足りません');
  return {
    ...config,
    interventions: [...config.interventions.filter((x) => x.monthPos <= iv.monthPos), iv],
  };
}

/** 適用月の月初（既存の同月介入を反映した）状態 */
export function stateAtApply(run: SimulationRun, applyPos: number): SimState {
  const state = structuredClone(applyPos === 0 ? run.initialState : run.months[applyPos - 1].state);
  run.config.interventions
    .filter((iv) => iv.monthPos === applyPos)
    .forEach((iv) => applyEffect(state, iv.effect));
  return state;
}

export interface RelationViolation { between: string[]; monthPos: number; problem: 'duplicate' | 'war_and_peace' }

export function relationViolations(run: SimulationRun): RelationViolation[] {
  const found = new Map<string, RelationViolation>();
  for (const step of run.steps) {
    const counts = new Map<string, number>();
    for (const r of step.state.relations) {
      const k = `${[...r.between].sort().join('|')}#${r.kind}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    for (const [k, n] of counts) {
      const [pair, kind] = k.split('#');
      const between = pair.split('|');
      const problem = n > 1 ? 'duplicate' : kind === 'war' && counts.has(`${pair}#peace`) ? 'war_and_peace' : null;
      if (problem && !found.has(`${pair}#${problem}`)) {
        found.set(`${pair}#${problem}`, { between, monthPos: Math.max(0, step.monthPos), problem });
      }
    }
  }
  return [...found.values()];
}

export function violationText(v: RelationViolation): string {
  const pair = v.between.map(factionName).join('・');
  return v.problem === 'duplicate'
    ? `${monthLabel(v.monthPos)}以降、${pair}の同じ関係が二重になります`
    : `${monthLabel(v.monthPos)}以降、${pair}の敵対と和睦が併存します`;
}

export interface Candidate {
  key: string;
  tool: ToolKind;
  /** 選択対象（地域・勢力・人物の id）。地図ハイライト用 */
  target: string;
  group: string;
  label: string;
  effect?: Effect;
  /** 選べない理由 */
  blocked?: string;
}

/** 道具で扱う主要フラグ（イベント前提に使われるもの） */
export const MAJOR_FLAGS = [...new Set(
  EVENTS.flatMap((e) => e.preconditions.flatMap((c) => (c.type === 'flag' ? [c.flag] : []))),
)];

const PROTECTION: Record<string, { label: string; effect: Effect }[]> = {
  'imagawa-yoshimoto': [
    { label: '駿河からの進軍を阻む（駿河を松平へ）', effect: { type: 'control', region: 'suruga', faction: 'matsudaira' } },
    { label: '織田・今川を停戦させる', effect: { type: 'relation_remove', between: ['imagawa', 'oda'], kind: 'war' } },
  ],
  'sakuma-morishige': [],
  'oda-hidetoshi': [],
  'hibino-kiyozane': [],
  'nagai-michiyasu': [],
  'udono-nagateru': [
    { label: '上之郷城を松平へ移管して陥落を避ける', effect: { type: 'control', region: 'kaminogo', faction: 'matsudaira' } },
  ],
};
for (const p of ['sakuma-morishige', 'oda-hidetoshi']) {
  PROTECTION[p] = [
    { label: '丸根砦を事前に明け渡す', effect: { type: 'control', region: 'marune', faction: 'imagawa' } },
    { label: '鷲津砦を事前に明け渡す', effect: { type: 'control', region: 'washizu', faction: 'imagawa' } },
  ];
}
for (const p of ['hibino-kiyozane', 'nagai-michiyasu']) {
  PROTECTION[p] = [{ label: '織田・斎藤を停戦させる', effect: { type: 'relation_remove', between: ['oda', 'saito'], kind: 'war' } }];
}

export const UNPROTECTABLE: Record<string, string> = {
  'saito-yoshitatsu': 'この人物の史実死は現行エンジンでは直接防げません（当主交代のみ実行可能）',
  'endo-morikazu': 'この人物の史実死は現行エンジンでは直接防げません（当主交代のみ実行可能）',
};

const hasRelation = (state: SimState, between: string[], kind: string) =>
  state.relations.some((r) => r.kind === kind && between.every((x) => r.between.includes(x)));

function effectChangesState(state: SimState, eff: Effect): boolean {
  if (eff.type === 'control') return state.regions[eff.region].controller !== eff.faction;
  if (eff.type === 'relation_remove') return hasRelation(state, eff.between, eff.kind);
  return true;
}

export function candidates(run: SimulationRun, tool: ToolKind, applyPos: number): Candidate[] {
  const state = stateAtApply(run, applyPos);
  const factions = Object.keys(state.factions).filter((f) => state.factions[f].exists);
  const out: Candidate[] = [];
  const push = (c: Omit<Candidate, 'tool' | 'key'>) =>
    out.push({ ...c, tool, key: `${tool}:${c.target}:${JSON.stringify(c.effect ?? c.label)}` });

  if (tool === 'water') {
    for (const [rid, r] of Object.entries(state.regions)) {
      for (const f of factions) {
        if (f === r.controller) continue;
        push({
          target: rid, group: regionName(rid), label: `${regionName(rid)}を${factionName(f)}の支配へ`,
          effect: { type: 'control', region: rid, faction: f },
        });
      }
    }
  } else if (tool === 'prune') {
    for (const r of state.relations) {
      push({
        target: r.between[0], group: '関係', label: `${r.between.map(factionName).join('・')}の${kindLabel(r.kind)}を断つ`,
        effect: { type: 'relation_remove', between: [...r.between], kind: r.kind },
      });
    }
    for (const flag of MAJOR_FLAGS) {
      if (!state.flags[flag]) continue;
      push({
        target: flag, group: '成立済みの前提', label: `「${FLAG_LABELS[flag] ?? flag}」を取り消す`,
        effect: { type: 'flag', flag, value: false },
      });
    }
  } else if (tool === 'seed') {
    const pairs = factions.flatMap((a, i) => factions.slice(i + 1).map((b) => [a, b]));
    for (const pair of pairs) {
      for (const kind of ['peace', 'war', 'subordinate']) {
        if (hasRelation(state, pair, kind)) continue;
        if (kind === 'war' && hasRelation(state, pair, 'peace')) continue;
        if (kind === 'peace' && hasRelation(state, pair, 'war')) continue;
        // subordinate は「前者が後者に従う」向きを持つので両向きを出す
        for (const between of kind === 'subordinate' ? [pair, [pair[1], pair[0]]] : [pair]) {
          const label = kind === 'subordinate'
            ? `${factionName(between[0])}を${factionName(between[1])}に従属させる`
            : `${between.map(factionName).join('・')}に${kindLabel(kind)}の種をまく`;
          push({ target: between[0], group: '関係', label, effect: { type: 'relation_add', between, kind } });
        }
      }
    }
    for (const flag of MAJOR_FLAGS) {
      if (state.flags[flag]) continue;
      push({
        target: flag, group: '未成立の前提', label: `「${FLAG_LABELS[flag] ?? flag}」を成立させる`,
        effect: { type: 'flag', flag, value: true },
      });
    }
    // 後の史実イベントと重複・矛盾する候補は、全月をドライランして選べなくする
    const existing = new Set(relationViolations(run).map(violationText));
    for (const c of out) {
      if (c.effect?.type !== 'relation_add') continue;
      const next = runSimulation({
        ...run.config,
        interventions: [
          ...run.config.interventions.filter((iv) => iv.monthPos <= applyPos),
          { id: 'dry-run', monthPos: applyPos, tool, effect: c.effect, label: c.label },
        ],
      });
      const bad = relationViolations(next).find((v) => !existing.has(violationText(v)));
      if (bad) c.blocked = violationText(bad);
    }
  } else {
    for (const [pid, p] of Object.entries(state.persons)) {
      if (!p.alive) continue;
      for (const preset of PROTECTION[pid] ?? []) {
        if (effectChangesState(state, preset.effect)) push({ target: pid, group: p.name, ...preset });
      }
      if (UNPROTECTABLE[pid]) {
        push({ target: pid, group: p.name, label: '史実死を防ぐ', blocked: UNPROTECTABLE[pid] });
      }
      const faction = state.factions[p.faction];
      if (faction?.exists && faction.head !== pid) {
        push({
          target: pid, group: p.name, label: `${p.name}を${factionName(p.faction)}の当主にする`,
          effect: { type: 'succession', faction: p.faction, new_head: pid },
        });
      }
    }
  }
  return out;
}

export function effectLabel(eff: Effect, state: SimState): string {
  switch (eff.type) {
    case 'control': return `${regionName(eff.region)}を${factionName(eff.faction)}へ`;
    case 'relation_add': return `${eff.between.map(factionName).join('・')}に${kindLabel(eff.kind)}`;
    case 'relation_remove': return `${eff.between.map(factionName).join('・')}の${kindLabel(eff.kind)}を解消`;
    case 'flag': return `「${FLAG_LABELS[eff.flag] ?? eff.flag}」を${eff.value ? '成立' : '取消'}`;
    case 'succession': return `${factionName(eff.faction)}の当主を${state.persons[eff.new_head].name}へ`;
    case 'death': return `${state.persons[eff.person].name}の死亡`;
    default: return eff.type;
  }
}

