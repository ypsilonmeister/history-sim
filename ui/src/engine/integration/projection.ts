import type { Incident, State } from '../incident/types.ts';
import national from '@data/national/world_1560.json';
import spec from '@data/owari/projection_1560.json';

export function project(s: State) {
  const regions = spec.regions.map((id) => s.regions[id]);
  const total = regions.reduce((v, r) => v + r.kokudaka, 0);
  const controller =
    Object.keys(s.factions).find(
      (id) => regions.reduce((v, r) => v + (r.controller === id ? r.kokudaka : 0), 0) * 2 > total,
    ) ?? null;
  const held = regions.filter((r) => controller && r.controller === controller);
  const sum = (key: 'population' | 'kokudaka' | 'garrison' | 'mobilizable_troops' | 'supply_stock') =>
    held.reduce((v, r) => v + r[key], 0) / spec.scale;
  const f = controller ? s.factions[controller] : null;
  return {
    controller,
    head: f?.head,
    heir: f?.heirs?.find((id) => s.persons[id].alive && s.persons[id].faction === controller),
    population: sum('population'),
    kokudaka: sum('kokudaka'),
    troops: sum('garrison') + sum('mobilizable_troops'),
    supply: sum('supply_stock'),
  };
}
export function causal(events: Incident[], change?: Incident): boolean {
  if (!change || change.roles.defender !== 'oda_yamato' || change.roles.attacker !== 'oda') return false;
  const byId = new Map(events.map((i) => [i.incident_id, i]));
  const parents = (i: Incident) => i.causal_links.map((id) => byId.get(id)!).filter(Boolean);
  const queue = parents(change);
  const completion = queue.find((i) => i.kind === 'infiltration_completed');
  const operation = completion?.outcome.infiltration_id;
  const seen = new Set<Incident>();
  while (queue.length) {
    const i = queue.pop()!;
    if (seen.has(i) || i.region_id !== change.region_id) continue;
    seen.add(i);
    if (completion) {
      if (!operation || i.outcome.infiltration_id !== operation || i.kind === 'infiltration_retargeted') continue;
    } else if (!change.campaign_id || i.campaign_id !== change.campaign_id) continue;
    if (i.kind === 'invasion_launched' || i.kind === 'infiltration_started') {
      if ((i.roles.attacker ?? i.roles.actor) !== change.roles.attacker) continue;
      if (
        parents(i).some(
          (r) =>
            r.kind === 'nominal_refuge' &&
            r.roles.host === 'oda' &&
            r.roles.against === 'oda_yamato' &&
            parents(r).some(
              (k) =>
                k.kind === 'lord_killed' &&
                k.roles.host === 'oda_yamato' &&
                r.roles.faction === k.roles.faction &&
                k.month_index <= r.month_index &&
                r.month_index < i.month_index &&
                change.month_index - k.month_index <= 12 &&
                change.month_index >= k.month_index,
            ),
        )
      )
        return true;
    } else queue.push(...parents(i));
  }
  return false;
}
export function evaluate(s: State, events: Incident[]) {
  const capture = (id: string) =>
    events.find((i) => i.kind === 'control_changed' && i.region_id === id && i.roles.attacker === 'oda');
  const k = capture('kiyosu'),
    kiyosu = k?.month_index,
    iwakura = capture('iwakura')?.month_index;
  const rebellion = events.find(
    (i) => i.kind.startsWith('rebellion_') && i.roles.person === 'oda-nobuyuki',
  )?.month_index;
  const projected = project(s),
    shiba = s.factions.shiba;
  const within = (m: number | undefined, a: number, b: number) => m != null && m >= a && m <= b;
  const checks = {
    A1: spec.required.every((id) => s.regions[id].controller === 'oda'),
    A2: ['oda_yamato', 'oda_ise'].every((id) =>
      events.some((i) => i.kind === 'house_absorbed' && i.roles.defender === id && i.roles.attacker === 'oda'),
    ),
    A3: s.factions.oda.head === 'oda-nobunaga' && s.persons['oda-nobunaga'].alive,
    A4: !!shiba.head && s.persons[shiba.head].alive && shiba.nominal_house?.host === 'oda',
    A5:
      projected.controller === national.regions.owari.controller &&
      projected.head === national.factions.oda.head &&
      projected.heir === national.factions.oda.heirs[0],
    B1: causal(events, k),
    B2: within(kiyosu, 18652, 18676),
    B3: kiyosu != null && iwakura != null && kiyosu < iwakura,
    B4: within(rebellion, 18673, 18708) && s.factions.oda.head === 'oda-nobunaga',
    B5: within(iwakura, 18703, 18720),
  };
  return {
    checks,
    kiyosu,
    iwakura,
    rebellion,
    kill: events.find((i) => i.kind === 'lord_killed')?.month_index,
    projected,
    shibaHost: shiba.nominal_house?.host,
    nobukiyo: s.persons['oda-nobukiyo'].role,
    survival: Object.values(s.factions).filter((f) => f.exists).length,
    narumi: s.regions.narumi.controller,
    ogawa: s.regions.ogawa.controller,
    relations: s.relations.filter((r) => r.between.includes('oda')),
  };
}

// C2 は勢力間の合計を交換する。弾正忠家の四圏は元の比率で按分し、端数は末尾で受ける。
export function exchangeResources(world: State) {
  const s = structuredClone(world);
  const oda = Object.values(s.regions).filter((r) => r.controller === 'oda');
  for (const key of ['population', 'kokudaka', 'garrison', 'mobilizable_troops'] as const) {
    const total = oda.reduce((n, r) => n + r[key], 0);
    const target = s.regions.kiyosu[key];
    let left = target;
    oda.forEach((r, i) => {
      r[key] = i === oda.length - 1 ? left : Math.floor((target * r[key]) / total);
      left -= r[key];
    });
    s.regions.kiyosu[key] = total;
  }
  return s;
}
