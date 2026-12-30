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
  const yoshimoto = world.persons['imagawa-yoshimoto'];
  const yoshimotoLeadership = 85;
  if (yoshimoto?.alive && Number.isFinite(yoshimoto.stats.leadership)
    && yoshimoto.stats.leadership !== yoshimotoLeadership) {
    out.push({
      id: 'strong-yoshimoto', title: '今川義元が名将だったら',
      watch: '大軍を率い切れる統率を与える。桶狭間と尾張・駿河の行方はどう変わるか。',
      preview: `今川義元：${STAT_LABELS.leadership} ${yoshimoto.stats.leadership} → ${yoshimotoLeadership}`,
      interventions: [{
        kind: 'set_stat', month_index: first, person_id: 'imagawa-yoshimoto',
        stat: 'leadership', value: yoshimotoLeadership,
      }],
    });
  }
  const active = (id: string) => world.factions[id]?.exists && !isStub(world, id);
  const hasRelation = (a: string, b: string, relation: string) => active(a) && active(b)
    && world.relations.some(r => r.between.includes(a) && r.between.includes(b) && r.kind === relation);
  if (hasRelation('oda', 'imagawa', 'war')) {
    out.push({
      id: 'owari-truce', title: '今川と織田が矛を収めたら',
      watch: '義元の生死は指定しない。両家が停戦すると、尾張での最初の衝突はどうなるか。',
      preview: '今川家と織田家：交戦 → 停戦',
      interventions: [{ kind: 'set_relation', month_index: first, between: ['imagawa', 'oda'], relation: 'truce' }],
    });
  }
  if (hasRelation('oda', 'mizuno', 'alliance')) {
    out.push({
      id: 'without-mizuno', title: '水野家との同盟がなかったら',
      watch: '敵には変えず、同盟だけを解く。尾張の勢力図を無介入の世界と見比べよう。',
      preview: '織田弾正忠家と水野家：同盟 → 関係なし',
      interventions: [{ kind: 'set_relation', month_index: first, between: ['oda', 'mizuno'], relation: null }],
    });
  }
  if (hasRelation('takeda', 'uesugi', 'war') || hasRelation('takeda', 'uesugi', 'hostile')) {
    out.push({
      id: 'kai-echigo-alliance', title: '武田と上杉が手を結んだら',
      watch: '信濃の対立を同盟へ変える。背後を気にしない両家はどの方面へ伸びるだろうか。',
      preview: '武田家と越後長尾家：同盟を結ぶ',
      interventions: [{ kind: 'set_relation', month_index: first, between: ['takeda', 'uesugi'], relation: 'alliance' }],
    });
  }
  return out;
}
