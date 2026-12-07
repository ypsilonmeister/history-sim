import { FLAG_LABELS, factionName, kindLabel, regionName, STAT_LABELS } from '../data/metadata';
import type { Condition, SimulationRun } from '../engine/types';

/** 不成立の前提を理由チップの文にする */
export function conditionText(c: Condition, run: SimulationRun): string {
  const name = (id: string) => run.initialState.persons[id].name;
  switch (c.type) {
    case 'alive': return `${name(c.person)}が生存していない`;
    case 'dead': return `${name(c.person)}が生きている`;
    case 'controls': return `${regionName(c.region)}が${factionName(c.faction)}の支配でない`;
    case 'faction_exists': return `${factionName(c.faction)}家が存在しない`;
    case 'flag': return `「${FLAG_LABELS[c.flag] ?? c.flag}」が${c.value ? '未成立' : '成立済み'}`;
    case 'relation': return `${c.between.map(factionName).join('・')}の${kindLabel(c.kind)}がない`;
    case 'stat': return `${name(c.person)}の${STAT_LABELS[c.stat]}が${c.gte}未満`;
  }
}
