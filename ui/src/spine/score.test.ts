import { describe, expect, it } from 'vitest';
import { monthIndex as m } from '../engine/incident/lineage.ts';
import type { IntegrationResult } from '../engine/integration/runner.ts';
import { battleTrace, observe, patternBattleTrace } from './observe.ts';
import { score, type Incident, type SpineObservation } from './score.ts';

const first = m(1560, 5);
const last = m(1573, 12);
const death = m(1564, 7);
const person = 'miyoshi-nagayoshi';
const mino = m(1567, 9);
const south = m(1568, 9);
const turn = m(1570, 4);
const full = '合格（発生）';
const input = '入力による一致';

function incident(kind: string, month_index: number, roles: Incident['roles'] = {}, region_id: string | null = null,
  causal_links: string[] = [], outcome: Incident['outcome'] = {}): Incident {
  return { kind, month_index, roles, region_id, causal_links, outcome, incident_id: [kind, month_index, region_id].join('/') };
}

// 全項目の条件を満たす小さな月末系列から、検査する条件だけを変える。
function fixture() {
  const transfers: Record<string, [string, number, string]> = {
    izumo: ['amago', m(1566, 11), 'mori'],
    mikawa: ['imagawa', first + 1, 'matsudaira'], mino: ['saito', mino, 'oda'],
    omi_south: ['rokkaku', south, 'oda'], suruga: ['imagawa', m(1568, 12), 'takeda'],
    omi_north: ['azai', m(1573, 8), 'oda'], echizen: ['asakura', m(1573, 8), 'oda'],
    kozuke_west: ['nagano-minowa', m(1566, 9), 'takeda'], kozuke_north: ['hojo', m(1560, 9), 'uesugi'],
    settsu_akutagawa: ['miyoshi', south + 1, 'oda'],
  };
  const held: Record<string, string> = {
    owari: 'oda', kai: 'takeda', echigo: 'uesugi', awa_shozui: 'miyoshi', sanuki_sogo: 'miyoshi',
  };
  const deaths: Record<string, number> = { [person]: death, 'takeda-harunobu': m(1573, 4), 'oda-nobunaga': last + 1,
    'amago-haruhisa': m(1560, 12), 'chosokabe-kunichika': m(1560, 6), 'mori-takamoto': m(1563, 8),
    'saito-yoshitatsu': m(1561, 5),
    'mori-motonari': m(1571, 6), 'hojo-ujiyasu': m(1571, 10), 'takeda-yoshinobu': m(1567, 10),
    'shimazu-takahisa': m(1571, 6), 'miyoshi-jikkyu': m(1562, 3), 'miyoshi-yoshioki': m(1563, 8),
    'atagi-fuyuyasu': m(1564, 5) };
  const heads: Record<string, string> = { miyoshi: person, takeda: 'takeda-harunobu', amago: 'amago-haruhisa',
    chosokabe: 'chosokabe-kunichika', mori: 'mori-takamoto', saito: 'saito-yoshitatsu' };
  const otherDeaths: Array<[string, string]> = [
    ['mori-motonari', 'mori'], ['hojo-ujiyasu', 'hojo'], ['takeda-yoshinobu', 'takeda'],
    ['shimazu-takahisa', 'shimazu'], ['miyoshi-jikkyu', 'miyoshi'], ['miyoshi-yoshioki', 'miyoshi'],
    ['atagi-fuyuyasu', 'miyoshi'],
  ];
  const chronicle = Object.entries(transfers).map(([id, [defender, when, attacker]]) =>
    incident('control_changed', when, { attacker, defender }, id));
  for (const [faction, predecessor] of Object.entries(heads)) {
    const when = deaths[predecessor];
    const died = incident('person_died', when, { person: predecessor, faction }, null, [], { reason: 'illness' });
    chronicle.push(died, incident('succession', when, { faction, predecessor, successor: 'heir' }, null, [died.incident_id]));
  }
  for (const [id, faction] of otherDeaths) {
    chronicle.push(incident('person_died', deaths[id], { person: id, faction }, null, [], { reason: 'illness' }));
  }
  const extinction = incident('faction_extinct', m(1569, 5), { faction: 'imagawa' });
  const alliance = incident('alliance_formed', m(1569, 6), { factions: ['hojo', 'uesugi'] });
  const revolt = incident('test_uprising', m(1563, 9), { faction: 'matsudaira' }, 'mikawa');
  const ishiyama = incident('test_uprising', m(1570, 9), { faction: 'oda' }, 'settsu_akutagawa');
  chronicle.push(extinction, alliance, revolt, ishiyama,
    incident('faction_dispersed', m(1573, 8), { faction: 'asakura' }),
    incident('house_absorbed', m(1573, 8), { defender: 'azai' }),
    incident('alliance_formed', m(1571, 12), { factions: ['takeda', 'hojo'] }),
    incident('relation_changed', m(1564, 7), { factions: ['otomo', 'mori'] }, null, [], { relation: 'truce' }));
  const o: SpineObservation = {
    first, last, chronicle,
    controller: (id, t) => {
      if (held[id]) return held[id];
      const [from, when, to] = transfers[id];
      return t < when ? from : to;
    },
    factionExists: (id, t) => id === 'imagawa' ? t < extinction.month_index
      : !['asakura', 'azai'].includes(id) || t < m(1573, 8),
    uprising: region => {
      const hit = region === 'mikawa' ? revolt : ishiyama;
      return { month: hit.month_index, incident_ids: [hit.incident_id] };
    },
    alive: (id, t) => t < deaths[id],
    head: (id, t) => t < deaths[heads[id]] ? heads[id] : 'heir',
    relation: (a, b, t) => {
      if ([a, b].includes('azai')) return t >= turn ? 'war' : null;
      if (a === 'uesugi' && b === 'hojo') return t < alliance.month_index ? 'hostile' : 'alliance';
      if (a === 'otomo' && b === 'mori') return t < m(1564, 7) ? 'war' : 'truce';
      if (a === 'takeda' && b === 'hojo') return t >= m(1568, 12) && t < m(1571, 12) ? 'hostile' : 'alliance';
      if (a === 'takeda' && b === 'oda') return t >= m(1572, 10) ? 'war' : null;
      return a === 'oda' && b === 'kitabatake' && t >= m(1569, 8) ? 'war' : null;
    },
    trace: id => ({ month: id.endsWith('mikatagahara') ? m(1572, 12)
      : id.endsWith('anegawa') ? m(1570, 6) : id.endsWith('kanegasaki') ? turn : id.includes('1560') ? first : m(1561, 10), incident_ids: [], scheduled_dependency: false }),
    referenceFact: () => true,
  };
  function move(region: string, when: number) {
    transfers[region][1] = when;
    chronicle.find(i => i.region_id === region)!.month_index = when;
  }
  function row(no: number) { return score(o).rows[no - 1]; }
  const died = chronicle.find(i => i.roles.person === person)!;
  const heir = chronicle.find(i => i.roles.predecessor === person)!;
  return { o, row, transfers, deaths, move, died, heir, extinction, alliance, revolt };
}

it('合成例で全件成立。一般則の病死や無侵攻の保持にも入力の印を付けない', () => {
  const result = score(fixture().o);
  expect(result.summary).toEqual({ passed: 43, required: 9, optional: 34, input: 0, failed: 0, truncated: 0, unknown: 0 });
  expect(result.rows.every(r => !r.signals.length && !r.inputs.length && r.fdm === null)).toBe(true);
});

it('期末生存: 期末まで生きていれば合格、途中で死ねば死亡月を FDM として不合格', () => {
  const aliveCase = fixture();
  expect(aliveCase.row(13)).toMatchObject({ status: full, month: last, offset: 0 });
  const deadCase = fixture();
  deadCase.deaths['oda-nobunaga'] = m(1570, 8);
  const r = deadCase.row(13);
  expect(r).toMatchObject({ status: '不合格', month: null, fdm: m(1570, 8) });
  expect(r.reasons).toEqual([{ month: m(1570, 8), reason: '期末まで生存せず' }]);
});

it('期間を延ばした実行でも、spine.json の period_end より後は合否に入れない（#448）', () => {
  const base = score(fixture().o);
  const longer = fixture();
  longer.deaths['oda-nobunaga'] = last + 1;
  expect(score({ ...longer.o, last: last + 12 })).toEqual(base);
});

describe('支配と順序', () => {
  it.each([[m(1566, 8), -12, full], [m(1568, 9), 12, full], [m(1566, 7), -13, '不合格'], [m(1568, 10), 13, '不合格']])(
    '両端を含めて判定 %i', (month, offset, status) => {
      const { move, row } = fixture();
      move('mino', month);
      expect(row(6)).toMatchObject({ month, offset, status, inWindow: status === full });
    });

  it('吸収で支配が移っても制圧にしない。浸透と自立には主体を要求', () => {
    const { o, row } = fixture();
    const i = o.chronicle.find(i => i.region_id === 'mino')!;
    i.kind = 'absorption';
    expect(row(6)).toMatchObject({ fdm: mino, signals: [{ code: 'N2a' }] });
    i.kind = 'infiltration_completed';
    i.roles.actor = 'oda';
    expect(row(6).status).toBe(full);
    i.kind = 'vassal_independence';
    i.roles.faction = 'oda';
    expect(row(6).status).toBe(full);
  });

  it('第三者を経た移転は直接でなく、無支配への変化も N1', () => {
    const { o, row } = fixture();
    const base = o.controller;
    o.controller = (id, t) => id === 'mino' && t === mino - 1 ? null : base(id, t);
    expect(row(6)).toMatchObject({ fdm: mino - 1, month: null, signals: [{ code: 'N1', faction: null }] });
    expect(row(6).reasons).toContainEqual({ month: mino, reason: '直接でない移行' });
  });

  it('前提と同月の移行は認め、前月は順序違反。さらに早い N1 があれば残す', () => {
    const { o, move, row } = fixture();
    move('mino', south);
    move('settsu_akutagawa', south);
    expect(row(7)).toMatchObject({ status: full, month: south });
    expect(row(20)).toMatchObject({ status: full, month: south });
    move('omi_south', south - 1);
    expect(row(7)).toMatchObject({ status: '不合格', fdm: south - 1 });
    expect(row(7).reasons).toContainEqual({ month: south - 1, reason: '順序違反' });
    const base = o.controller;
    o.controller = (id, t) => id === 'omi_south' && t === first ? 'azai' : base(id, t);
    expect(row(7).fdm).toBe(first);
    expect(row(7).reasons).toContainEqual({ month: south - 1, reason: '順序違反' });
  });

  it('前提未達の月を継承する。前提の入力一致は達成扱い', () => {
    const { o, move, row } = fixture();
    move('mino', last + 1);
    expect(row(7)).toMatchObject({ fdm: mino + 1, month: south });
    move('mino', mino);
    o.specifiedInputs = { [o.chronicle.find(i => i.region_id === 'mino')!.incident_id]: 'directive' };
    expect(row(6).status).toBe(input);
    expect(row(7).status).toBe(full);
  });

  it('再喪失後に取り返しても失敗。三河の窓内の今川奪還も含む', () => {
    const { o, row } = fixture();
    const base = o.controller;
    o.controller = (id, t) => id === 'mikawa' && t === m(1563, 3) ? 'imagawa'
      : id === 'mino' && t === mino + 4 ? 'saito' : base(id, t);
    expect(row(2).fdm).toBe(m(1563, 3));
    expect(row(6).fdm).toBe(mino + 4);
    o.relation = () => 'subordinate';
    expect(row(2).fdm).toBe(m(1565, 1));
  });

  it('打ち切りでも確定違反を優先。通期在任と越前未移行だけを打ち切る', () => {
    const { o, row, move, deaths } = fixture();
    deaths['takeda-harunobu'] = last + 1;
    o.chronicle = o.chronicle.filter(i => i.roles.person !== 'takeda-harunobu' && i.roles.predecessor !== 'takeda-harunobu');
    move('omi_north', last + 1);
    move('echizen', last + 1);
    const base = o.controller;
    o.controller = (id, t) => id === 'omi_north' && t >= m(1561, 12) ? 'asakura' : base(id, t);
    expect(row(10)).toMatchObject({ status: '打ち切り未達', fdm: m(1573, 5) });
    expect(row(11)).toMatchObject({ status: '不合格', fdm: m(1561, 12) });
    expect(row(12)).toMatchObject({ status: '打ち切り未達', fdm: m(1573, 9) });
    expect(score(o).summary).toMatchObject({ failed: 1, truncated: 2 });
  });

  it('往復は2回から。保持に失敗した最初の月を残す', () => {
    const { o, row } = fixture();
    const base = o.controller;
    o.controller = (id, t) => id === 'echigo' && [first, first + 2].includes(t) ? 'takeda' : base(id, t);
    expect(row(4).fdm).toBe(first);
    expect(row(4).signals.filter(s => s.code === 'N3b')).toHaveLength(3);
  });

  it('再侵攻の重複窓は連鎖でまとめ、12か月保持した窓を除く。N3a 単独では落とさない', () => {
    const { o, row } = fixture();
    for (const delta of [0, 10, 20, 30, 40, 50]) {
      o.chronicle.push(incident('invasion_launched', first + delta, { attacker: 'oda' }, 'mino'));
    }
    expect(row(6)).toMatchObject({ status: full, signals: [{ code: 'N3a', month: first }] });
    for (const delta of [-3, -2, -1]) o.chronicle.push(incident('invasion_launched', mino + delta, { attacker: 'oda' }, 'mino'));
    expect(row(6).signals).toHaveLength(1);
  });
});

describe('当主在任中の死と継承', () => {
  it('戦死は発生。介入の因果と結果指定には入力の根拠を残す', () => {
    const { o, row, died } = fixture();
    died.outcome.reason = 'battle';
    expect(row(5)).toMatchObject({ status: full, month: death, succession: death });
    const intervention = incident('intervention', death);
    o.chronicle.push(intervention);
    died.causal_links = [intervention.incident_id];
    expect(row(5).status).toBe(input);
    died.causal_links = [];
    o.specifiedInputs = { [died.incident_id]: 'death-date' };
    expect(row(5).inputs[0]).toContain('death-date');
    expect(row(5).status).toBe(input);
  });

  it.each(['succession_pending_birth', 'succession_unknown'])('摂政 %s 経由の継承は死亡窓後も許容', kind => {
    const { o, row, died, heir } = fixture();
    const regent = incident(kind, death, { faction: 'miyoshi', predecessor: person }, null, [died.incident_id]);
    o.chronicle.push(regent);
    heir.roles.predecessor = null;
    heir.causal_links = [regent.incident_id];
    heir.month_index = m(1565, 9);
    const base = o.head;
    o.head = (id, t) => id === 'miyoshi' && t >= death && t < heir.month_index ? null : base(id, t);
    expect(row(5)).toMatchObject({ status: full, month: death, succession: heir.month_index, offset: 0 });
    regent.roles.faction = 'takeda';
    expect(row(5).fdm).toBe(heir.month_index);
    o.factionExists = (_, t) => t !== death + 1;
    expect(row(5).fdm).toBe(death + 1);
  });

  it('生前退任を後日の死亡で取り消さない', () => {
    const { o, row } = fixture();
    o.head = (_, t) => t < death - 2 ? person : 'heir';
    expect(row(5)).toMatchObject({ fdm: death - 2, signals: [{ code: 'N2b' }] });
  });

  it('因果なしの就任、空位、同月断絶はすべて失敗', () => {
    const { o, row, heir } = fixture();
    heir.causal_links = [];
    expect(row(5).fdm).toBe(death);
    o.head = (_, t) => t < death ? person : null;
    expect(row(5).fdm).toBe(death);
    o.factionExists = (_, t) => t < death;
    expect(row(5)).toMatchObject({ fdm: death, signals: [{ code: 'N2b' }] });
  });

  it('死亡記録が欠落した場合は測れない', () => {
    const { o, row, died } = fixture();
    o.chronicle = o.chronicle.filter(i => i !== died);
    expect(row(5).status).toBe('測れない');
  });
});

describe('人物の死亡（person_death）', () => {
  it.each([
    [m(1570, 6), -12, full, null],
    [m(1572, 6), 12, full, null],
    [m(1570, 5), -13, '不合格', m(1570, 5)],
    [m(1572, 7), 13, '不合格', m(1571, 7)],
  ])('許容窓の両端境界 %i', (month, offset, status, fdm) => {
    const { o, row, deaths } = fixture();
    deaths['mori-motonari'] = month;
    const died = o.chronicle.find(i => i.kind === 'person_died' && i.roles.person === 'mori-motonari')!;
    died.month_index = month;
    expect(row(25)).toMatchObject({ month, offset, status, inWindow: status === full, fdm });
  });

  it('死因は一般則なら合格（発生）、介入・因果リンク・指定入力は入力による一致', () => {
    for (const reason of ['illness', 'battle', 'wipeout']) {
      const { o, row } = fixture();
      const died = o.chronicle.find(i => i.kind === 'person_died' && i.roles.person === 'miyoshi-jikkyu')!;
      died.outcome.reason = reason;
      expect(row(29)).toMatchObject({ status: full, month: m(1562, 3), notes: [`死亡（${reason}）`], inputs: [] });
    }
    const direct = fixture();
    const d1 = direct.o.chronicle.find(i => i.kind === 'person_died' && i.roles.person === 'miyoshi-jikkyu')!;
    d1.outcome.reason = 'intervention';
    expect(direct.row(29).status).toBe(input);

    const linked = fixture();
    const d2 = linked.o.chronicle.find(i => i.kind === 'person_died' && i.roles.person === 'miyoshi-jikkyu')!;
    const intervention = incident('intervention', m(1562, 3));
    linked.o.chronicle.push(intervention);
    d2.causal_links = [intervention.incident_id];
    expect(linked.row(29).status).toBe(input);

    const specified = fixture();
    const d3 = specified.o.chronicle.find(i => i.kind === 'person_died' && i.roles.person === 'miyoshi-jikkyu')!;
    specified.o.specifiedInputs = { [d3.incident_id]: 'death-date' };
    expect(specified.row(29).status).toBe(input);
    expect(specified.row(29).inputs[0]).toContain('death-date');
  });

  it('死亡なし時は窓末が観測期末以内なら不合格、超えるなら打ち切り未達', () => {
    const failed = fixture();
    failed.deaths['mori-motonari'] = last + 1;
    failed.o.chronicle = failed.o.chronicle.filter(i => i.roles.person !== 'mori-motonari');
    expect(failed.row(25)).toMatchObject({ status: '不合格', month: null, fdm: m(1571, 7) });
    expect(failed.row(25).reasons).toEqual([{ month: m(1571, 7), reason: '移行なし' }]);

    const truncated = fixture();
    truncated.o.last = m(1571, 12);
    truncated.deaths['mori-motonari'] = truncated.o.last + 1;
    truncated.o.chronicle = truncated.o.chronicle.filter(i => i.roles.person !== 'mori-motonari');
    expect(truncated.row(25)).toMatchObject({ status: '打ち切り未達', month: null, fdm: m(1571, 7) });
  });

  it('死亡記録が欠落し生存フラグが false の月があれば測れない', () => {
    const { o, row } = fixture();
    o.chronicle = o.chronicle.filter(i => i.roles.person !== 'hojo-ujiyasu');
    const r = row(26);
    expect(r).toMatchObject({ status: '測れない', fdm: null });
    expect(r.notes).toContain('死亡記録なし');
  });

  it('生前退任や勢力断絶があっても N2b を出さず合格（発生）', () => {
    const { o, row } = fixture();
    o.chronicle.push(incident('abdication', m(1566, 1), { faction: 'shimazu', predecessor: 'shimazu-takahisa' }));
    o.head = (id, t) => id === 'shimazu' ? (t < m(1566, 1) ? 'shimazu-takahisa' : 'shimazu-yoshihisa') : null;
    o.factionExists = (id, t) => !(id === 'shimazu' && t >= m(1568, 1));
    expect(row(28)).toMatchObject({ status: full, month: m(1571, 6), fdm: null, signals: [] });
  });
});

describe('合戦・外交の証拠', () => {
  it('桶狭間での義元生存、窓外の合戦、合戦なしでそれぞれ最初の乖離を採る', () => {
    const { o, row } = fixture();
    o.trace = () => null;
    o.referenceFact = () => false;
    const battle = incident('battle', first, { attacker: 'imagawa', defender: 'oda' }, 'owari');
    o.chronicle.push(battle);
    expect(row(1).fdm).toBe(first);
    expect(row(1).reasons[0].reason).toContain('義元');
    battle.month_index = m(1560, 9);
    expect(row(1).fdm).toBe(m(1560, 7));
    expect(row(3).fdm).toBe(m(1561, 11));
    o.chronicle.push(incident('battle', m(1561, 6), { attacker: 'uesugi', defender: 'takeda' }, 'shinano_north'));
    expect(row(3).fdm).toBe(m(1561, 6));
  });

  it('割当全体の予定依存と ID を残し、配列の先頭や死亡月でなく合戦月を使う', () => {
    const { o, row, died } = fixture();
    const battle = incident('battle', first);
    const ids = [died.incident_id, battle.incident_id];
    const assignment = { tier: 'exact' as const, passed: true, exact: true, partial_or_better: true,
      incident_ids: ids, scheduled_dependency: true as const };
    const trace = battleTrace(assignment, [died, battle])!;
    expect(trace).toEqual({ month: first, incident_ids: ids, scheduled_dependency: true });
    o.trace = id => ({ ...trace, month: id.includes('1560') ? first : m(1561, 10) });
    expect(row(1).status).toBe(input);
    expect(row(3).status).toBe(input);
  });

  it('相手不明の発進を除外。攻守が明示された合戦・支配移転は拾う', () => {
    const { o, row } = fixture();
    o.relation = () => null;
    o.chronicle.push(incident('invasion_launched', turn, { attacker: 'azai' }, 'owari'));
    expect(row(9).fdm).toBe(turn + 1);
    const conflict = incident('battle', turn, { attacker: 'oda', defender: 'azai' }, 'owari');
    o.chronicle.push(conflict);
    expect(row(9).status).toBe(full);
    conflict.kind = 'control_changed';
    expect(row(9).status).toBe(full);
    conflict.month_index = turn - 13;
    expect(row(9).fdm).toBe(turn - 13);
  });

  it('初期同盟のある組は、同盟を敵対に数えず最初の敵対で判定する', () => {
    expect(fixture().row(21)).toMatchObject({
      status: full, month: m(1568, 12), notes: ['初期は同盟。最初の敵対で判定'],
    });
  });

  it('該当する予定外交だけに印を付ける', () => {
    const { o, row } = fixture();
    const change = incident('relation_changed', turn, { factions: ['oda', 'saito'] }, null, [],
      { relation: 'war', scheduled: 'war-1' });
    o.chronicle.push(change);
    expect(row(9).status).toBe(full);
    change.roles.factions = ['oda', 'azai'];
    expect(row(9)).toMatchObject({ status: input, inputs: ['予定 war-1'] });
  });
});

it('初月の移転前の支配、勢力の断絶、月末外交はキーフレームから読む', () => {
  const initial = { regions: { mino: { controller: 'saito' } }, factions: { saito: { exists: true } }, relations: [] };
  const final = { factions: { saito: { exists: false } }, relations: [{ between: ['oda', 'azai'], kind: 'war' }] };
  const o = observe({ first, last: first, chronicle: [],
    seriesStates: { [first]: { regions: { mino: { controller: 'oda' } }, factions: { saito: { head: null } } } },
    timeline: { getStateAtMonth: (t: number) => t === first - 1 ? initial : final },
  } as unknown as IntegrationResult, {}, {}, { targets: [] });
  expect(o.controller('mino', first - 1)).toBe('saito');
  expect(o.controller('mino', first)).toBe('oda');
  expect(o.factionExists('saito', first)).toBe(false);
  expect(o.relation('azai', 'oda', first)).toBe('war');
});

const boundaries = [-13, -12, 12, 13];
function checkWindow(offset: number) {
  const inWindow = Math.abs(offset) <= 12;
  return { offset, inWindow, status: inWindow ? full : '不合格', signals: [] };
}

describe('勢力の断絶（faction_extinct）', () => {
  it.each(boundaries)('断絶のずれ %i か月', offset => {
    const { row, extinction } = fixture();
    extinction.month_index += offset;
    expect(row(32)).toMatchObject(checkWindow(offset));
  });

  it('断絶・離散・吸収を区別し、介入の因果と指定入力を遡る', () => {
    const { o, row, extinction } = fixture();
    expect([32, 33, 34].map(n => row(n).notes[0])).toEqual([
      '断絶（faction_extinct）', '断絶（faction_dispersed）', '断絶（house_absorbed）',
    ]);
    const cause = incident('intervention', extinction.month_index);
    o.chronicle.push(cause);
    extinction.causal_links.push(cause.incident_id);
    expect(row(32).status).toBe(input);
    extinction.causal_links = [];
    o.specifiedInputs = { [extinction.incident_id]: '指定断絶' };
    expect(row(32).status).toBe(input);
  });

  it('記録欠落と無領存続を区別し、存続は窓末で判定する', () => {
    const { o, row, extinction } = fixture();
    o.chronicle = o.chronicle.filter(i => i !== extinction);
    expect(row(32)).toMatchObject({ status: '測れない', fdm: null, notes: ['断絶記録なし'], reasons: [] });
    o.factionExists = () => true;
    o.last = m(1570, 5);
    expect(row(32).status).toBe('不合格');
    o.last--;
    expect(row(32).status).toBe('打ち切り未達');
  });
});

describe('同盟の成立・関係の好転（relation_improve）', () => {
  it.each(boundaries)('敵対から同盟へのずれ %i か月', offset => {
    const { row, alliance } = fixture();
    alliance.month_index += offset;
    expect(row(35)).toMatchObject(checkWindow(offset));
  });

  it('予定打診・予定外交・介入・指定入力と一般則を区別する', () => {
    const { o, row, alliance } = fixture();
    expect(row(35).status).toBe(full);
    o.specifiedInputs = { [alliance.incident_id]: '指定同盟' };
    expect(row(35).status).toBe(input);
    delete o.specifiedInputs;
    alliance.outcome = { scheduled: 'offer' };
    expect(row(35)).toMatchObject({ status: input, inputs: ['予定 offer'] });
    alliance.kind = 'relation_changed';
    alliance.outcome = { scheduled: 'change', relation: 'alliance' };
    expect(row(35)).toMatchObject({ status: input, inputs: ['予定 change'] });
    const change = incident('intervention', alliance.month_index, alliance.roles);
    o.chronicle.push(change);
    expect(row(35)).toMatchObject({ status: input, inputs: [`介入 ${change.incident_id}`] });
  });

  it('破綻前の再結成を飛ばし、破綻がなければ復活を認めない', () => {
    const { o, row } = fixture();
    const base = o.relation;
    o.relation = (a, b, t) => t === first ? null : base(a, b, t);
    expect(row(36)).toMatchObject({ status: full, month: m(1571, 12) });
    o.relation = (_, __, t) => t === first ? null : 'alliance';
    expect(row(36)).toMatchObject({ status: '不合格', month: null });
    expect(row(36).reasons.map(r => r.reason)).toContain('前提不成立（spine-21）');
  });

  it('初期同盟の継続は成立に数えない', () => {
    const { o, row } = fixture();
    o.relation = () => 'alliance';
    expect(row(35)).toMatchObject({ status: '不合格', month: null });
    o.last = m(1570, 5);
    expect(row(35).status).toBe('打ち切り未達');
  });

  it.each([
    ['war', null, full], ['war', 'truce', full], ['war', 'alliance', full],
    ['hostile', null, full], ['hostile', 'truce', full], ['hostile', 'alliance', full],
    [null, 'truce', full], [null, 'alliance', full], ['truce', 'alliance', full],
    ['war', 'hostile', '不合格'], ['hostile', 'war', '不合格'], ['alliance', null, '不合格'],
    ['alliance', 'truce', '不合格'], ['war', 'subordinate', '不合格'], ['subordinate', 'alliance', '不合格'],
  ])('和睦判定 %s → %s', (prev, curr, status) => {
    const { o, row } = fixture();
    o.relation = (_, __, t) => t < m(1564, 7) ? prev : curr;
    expect(row(37)).toMatchObject({ status, month: status === full ? m(1564, 7) : null });
  });
});

describe('一揆の発生（uprising）', () => {
  it.each(boundaries)('2か月の基準からのずれ %i か月', offset => {
    const { row, revolt } = fixture();
    revolt.month_index = m(1563, offset < 0 ? 9 : 10) + offset;
    expect(row(38)).toMatchObject(checkWindow(offset));
  });

  it('未実装と観測済みの未発生を区別する', () => {
    const { o, row } = fixture();
    delete o.uprising;
    expect(row(38)).toMatchObject({ status: '測れない', fdm: null, notes: ['一揆機構未実装'], reasons: [] });
    o.uprising = () => null;
    o.last = m(1564, 10);
    expect(row(38).status).toBe('不合格');
    o.last--;
    expect(row(38).status).toBe('打ち切り未達');
  });

  it('対象を渡し、予定依存・指定入力・介入の因果を拾う', () => {
    const { o, row, revolt } = fixture();
    const hit = { month: revolt.month_index, incident_ids: [revolt.incident_id], reason: '蜂起', scheduled_dependency: true };
    o.uprising = (region, faction) => {
      if (region === 'settsu_akutagawa') {
        expect(faction).toBe('oda');
        return null;
      }
      expect([region, faction]).toEqual(['mikawa', 'matsudaira']);
      return hit;
    };
    expect(row(38)).toMatchObject({ status: input, inputs: ['予定依存 mikawa'], notes: ['一揆（蜂起）'] });
    hit.scheduled_dependency = false;
    o.specifiedInputs = { [revolt.incident_id]: '指定蜂起' };
    expect(row(38).status).toBe(input);
    delete o.specifiedInputs;
    const cause = incident('intervention', first);
    revolt.causal_links.push(cause.incident_id);
    o.chronicle.push(cause);
    expect(row(38).status).toBe(input);
  });
});

describe('中国の支配移行と受け入れ期間外の照合（§11-110）', () => {
  it('出雲の移行は基準の12か月前を含み、石山は一揆観測がなければ測れない', () => {
    const { o, row, move } = fixture();
    move('izumo', m(1565, 11));
    expect(row(39)).toMatchObject({ status: full, offset: -12 });
    move('izumo', m(1565, 10));
    expect(row(39).status).toBe('不合格');
    delete o.uprising;
    expect(row(41)).toMatchObject({ status: '測れない', fdm: null, notes: ['一揆機構未実装'] });
  });

  it('三方ヶ原の窓内で武田が敗れた候補は勝敗不一致とする', () => {
    const { o, row } = fixture();
    o.trace = () => null;
    const month = m(1572, 12);
    o.chronicle.push(incident('battle', month, { attacker: 'takeda', defender: 'matsudaira' },
      'mikawa', [], { battle_outcome: 'defender_victory' }));
    expect(row(40).reasons).toContainEqual({ month, reason: '候補（勝敗不一致）' });
  });

  it('採用済み exact の最初の通常勢力戦を選び、因果リンクを遡って予定を検出する', () => {
    const targets = { targets: [{ event_id: 'event', order: 1, tier: 'excluded' as const,
      in_digest: false, pattern_id: 'pattern' }] };
    const ids = ['stub', 'partial', 'contested', 'first', 'last'];
    const chronicle = ids.map((id, i) => ({ ...incident('battle', turn + i,
      { attacker: id === 'stub' ? 'stub' : 'oda', defender: 'asakura' }), incident_id: id,
      causal_links: id === 'first' ? ['cause'] : [] }));
    const matches = ids.map(id => ({ match_id: id, pattern_id: 'pattern', primary_incident_id: id,
      candidate_incident_ids: [id], status: id === 'partial' ? 'partial' : 'exact',
      resolution_state: id === 'contested' ? 'contested' : 'accepted' })).reverse();
    const run = { chronicle: [...chronicle, { incident_id: 'cause', causal_links: ['first', 'root'], outcome: {} },
      { incident_id: 'root', causal_links: [], outcome: { scheduled: true } }],
      state: { factions: { stub: { stub: {} }, oda: {}, asakura: {} } }, namingReport: { matches } } as unknown as IntegrationResult;
    expect(patternBattleTrace(run, 'event', targets)).toEqual({
      month: turn + 3, incident_ids: ['first'], scheduled_dependency: true,
    });
    expect(patternBattleTrace(run, 'other', targets)).toBeNull();
    run.abortedOnInvariantViolation = true;
    expect(patternBattleTrace(run, 'event', targets)).toBeNull();
  });
});
