import { isStub, type Intervention, type State } from '../engine/incident/index.ts';
import { STAT_LABELS } from '../engine/integration/text.ts';

export interface WhatIfPreset {
  id: string; title: string; watch: string; preview: string; interventions: Intervention[];
}

/** 開始盤面だけを読む。お題は通常の手入れと同じレコードで、エンジンに特別扱いはない。 */
export function whatIfPresets(world: State, first: number): WhatIfPreset[] {
  const out: WhatIfPreset[] = [];
  const nobunaga = world.persons['oda-nobunaga'];
  const stats = ['leadership', 'valor', 'intellect'];
  const value = 50;
  if (nobunaga?.alive && stats.every(s => Number.isFinite(nobunaga.stats[s]))
    && stats.some(s => nobunaga.stats[s] !== value)) {
    out.push({
      id: 'ordinary-nobunaga', title: '信長が凡将だったら',
      watch: '能力値だけを変える。織田の軍を率いるのは、まだ信長だろうか。',
      preview: '織田信長：' + stats.map(s => `${STAT_LABELS[s]} ${nobunaga.stats[s]} → ${value}`).join('、'),
      interventions: stats.map(stat => ({ kind: 'set_stat', month_index: first, person_id: 'oda-nobunaga', stat, value })),
    });
  }
  const active = (id: string) => world.factions[id]?.exists && !isStub(world, id);
  const hasRelation = (other: string, relation: string) => active('oda') && active(other)
    && world.relations.some(r => r.between.includes('oda') && r.between.includes(other) && r.kind === relation);
  if (hasRelation('imagawa', 'war')) {
    out.push({
      id: 'owari-truce', title: '今川と織田が矛を収めたら',
      watch: '義元の生死は指定しない。両家が停戦すると、尾張での最初の衝突はどうなるか。',
      preview: '今川家と織田家：交戦 → 停戦',
      interventions: [{ kind: 'set_relation', month_index: first, between: ['imagawa', 'oda'], relation: 'truce' }],
    });
  }
  if (hasRelation('mizuno', 'alliance')) {
    out.push({
      id: 'without-mizuno', title: '水野家との同盟がなかったら',
      watch: '敵には変えず、同盟だけを解く。尾張の勢力図を無介入の世界と見比べよう。',
      preview: '織田弾正忠家と水野家：同盟 → 関係なし',
      interventions: [{ kind: 'set_relation', month_index: first, between: ['oda', 'mizuno'], relation: null }],
    });
  }
  const supply = world.factions.oda?.treasury_supply;
  if (active('oda') && supply > 0) {
    out.push({
      id: 'empty-granary', title: '織田の蔵が空だったら',
      watch: '各地の備蓄には手を加えない。蔵を空にしたあと、織田の次の動きは変わるだろうか。',
      // 蔵は手入れより前に当月の生産を受け取る。初期値を投入直前の値として表示しない。
      preview: '織田方：当月の生産後、蔵の兵糧を 0 にする',
      interventions: [{ kind: 'set_resource', month_index: first, target_type: 'faction', target_id: 'oda', field: 'treasury_supply', value: 0 }],
    });
  }
  return out;
}
