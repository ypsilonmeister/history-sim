/** Issue #86: 同じ振幅・シードで2つの全国版入力を比較する。 */
import { resolve } from 'node:path';
import { type Incident, type State } from '../src/engine/incident/index';
import { checkReferenceFacts, validateReference } from '../src/engine/integration/referenceFacts';
import { runWithNaming, type IntegrationResult } from '../src/engine/integration/runner';
import { assignTargets, parseTraceTargets } from '../src/engine/integration/trace';
import { buildRegistry, mergePatternData } from '../src/engine/naming/index';
import { intList, readJson } from './cli-common';

function load(root: string) {
  const read = (name: string) => readJson(resolve(root, 'data', name + '.json'));
  return {
    world: read('national/world_1560') as State,
    registry: buildRegistry(mergePatternData(read('patterns/s0_patterns'), read('national/patterns'))),
    reference: validateReference(read('national/reference')),
    targets: parseTraceTargets(read('national/trace_targets')),
  };
}

/** 参照は値・オブジェクトキー・状態差分のパスにある。 */
function mentions(value: unknown, ids: ReadonlySet<string>): boolean {
  if (typeof value === 'string') return ids.has(value) || value.split('.').some((part) => ids.has(part));
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, child]) => ids.has(key) || mentions(child, ids));
}

function normalize(value: unknown, ids: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') {
    return ids.get(value) ?? value.split('.').map((part) => ids.get(part) ?? part).join('.');
  }
  if (Array.isArray(value)) return value.map((part) => normalize(part, ids));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .map(([key, part]) => [ids.get(key) ?? key, normalize(part, ids)] as const)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

function existingSubjects(initial: Set<string>, added: Set<string>, run: IntegrationResult) {
  const subjects = new Set(initial);
  const generated = new Map<string, string>();
  const signatures = new Map<string, string[]>();
  const add = (id: string, signature: string) => {
    subjects.add(id);
    const group = signatures.get(signature) ?? [];
    group.push(id);
    signatures.set(signature, group);
    generated.set(id, signature);
  };
  const initialHistory = new Set(run.chronicle.flatMap((i) => i.state_diffs
    .filter((d) => d.before == null && d.after != null && /^(persons|factions)\.[^.]+$/.test(d.path))
    .map((d) => d.path.split('.')[1])));
  for (const monthly of Object.values(run.seriesStates)) {
    for (const id of [...Object.keys(monthly.factions), ...Object.keys(monthly.persons), ...Object.keys(monthly.regions)]) {
      if (!added.has(id) && !initialHistory.has(id)) subjects.add(id);
    }
  }
  for (const i of run.chronicle) {
    const { person, father, mother } = i.roles;
    if (i.kind === 'person_born' && typeof person === 'string' && mentions([father, mother, i.roles.faction], subjects)) {
      add(person, JSON.stringify(normalize([i.kind, i.month_index, father, mother], generated)));
    }
    if (mentions([i.region_id, i.roles], subjects)) {
      for (const diff of i.state_diffs) {
        const [table, id, field] = diff.path.split('.');
        if (table === 'factions' && id && !field && diff.before == null && !subjects.has(id)) {
          add(id, JSON.stringify(normalize([i.kind, i.month_index, i.region_id, i.roles], generated)));
        }
      }
    }
  }
  for (const [key, values] of signatures) {
    if (values.length > 1) values.forEach((id) => generated.delete(id));
    else generated.set(values[0], `generated:${key}`);
  }
  return { subjects, generated, signatures };
}

function comparable(run: IntegrationResult, existing: ReturnType<typeof existingSubjects>) {
  const { subjects, generated } = existing;
  const naming = run.namingReport!;
  const selected = new Set(run.chronicle.filter((i) =>
    mentions([i.region_id, i.roles, i.state_diffs], subjects)).map((i) => i.incident_id));
  const matches = new Set<string>();
  const conflicts = new Set<string>();
  const incidents = new Set(run.chronicle.map((i) => i.incident_id));
  const addReferences = (value: unknown) => {
    if (typeof value === 'string' && incidents.has(value)) selected.add(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(addReferences);
  };
  for (let size = -1; size !== selected.size + matches.size + conflicts.size;) {
    size = selected.size + matches.size + conflicts.size;
    for (const i of run.chronicle) if (selected.has(i.incident_id)) addReferences(i);
    for (const match of naming.matches) {
      if (!matches.has(match.match_id) && !mentions(match, selected)) continue;
      matches.add(match.match_id);
      addReferences(match);
    }
    for (const [incident, annotations] of Object.entries(naming.incident_annotations)) {
      if (selected.has(incident) || annotations.some((id) => matches.has(id))) {
        selected.add(incident);
        annotations.forEach((id) => matches.add(id));
      }
    }
    for (const conflict of naming.conflicts) {
      if (!conflict.match_ids.some((id) => matches.has(id))) continue;
      conflicts.add(conflict.conflict_id);
      conflict.match_ids.forEach((id) => matches.add(id));
      if (conflict.winner_match_id) matches.add(conflict.winner_match_id);
      addReferences(conflict);
    }
  }
  const ids = new Map(generated);
  const chronicle = run.chronicle.filter((i) => selected.has(i.incident_id));
  const monthly = new Map<number, number>();
  for (const i of chronicle) {
    const order = (monthly.get(i.month_index) ?? 0) + 1;
    monthly.set(i.month_index, order);
    ids.set(i.incident_id, `event:${i.month_index}:${order}`);
    if (i.campaign_id && !ids.has(i.campaign_id)) ids.set(i.campaign_id, `campaign:${ids.get(i.incident_id)}`);
  }
  const selectedMatches = naming.matches.filter((m) => matches.has(m.match_id));
  for (const match of selectedMatches) ids.set(match.match_id, JSON.stringify([
    match.pattern_id, normalize(match.candidate_incident_ids, ids), ids.get(match.primary_incident_id),
  ]));
  const selectedConflicts = naming.conflicts.filter((c) => conflicts.has(c.conflict_id));
  for (const { conflict_id, match_ids } of selectedConflicts) {
    ids.set(conflict_id, JSON.stringify(normalize(match_ids, ids)));
  }
  return {
    ids,
    chronicle: chronicle.map((i) => normalize(i, ids)),
    naming: [
      ...selectedMatches.map((m) => normalize(m, ids)),
      ...selectedConflicts.map((c) => normalize(c, ids)),
      ...Object.entries(naming.incident_annotations).filter(([id]) => selected.has(id))
        .map((e) => normalize(e, ids)),
    ],
  };
}

function firstDifference<T>(before: T[], after: T[]) {
  for (let index = 0; index < Math.max(before.length, after.length); index++) {
    if (JSON.stringify(before[index]) !== JSON.stringify(after[index])) {
      return { before: before[index] ?? null, after: after[index] ?? null };
    }
  }
  return null;
}

function interactions(i: Incident): [string, string][] {
  const r = i.roles;
  if (i.kind === 'alliance_formed' || i.kind === 'alliance_rejected') {
    return (r.proposers as string[]).map((from) => [from, (r.factions as string[]).find((id) => id !== from)!]);
  }
  if (i.kind.startsWith('intrigue_') && r.target_kind === 'person') return [[String(r.actor), String(r.target_faction)]];
  if (i.kind.startsWith('defection_') && r.target_faction) return [[String(r.faction), String(r.target_faction)]];
  return [];
}

export function compareOmi([baseRoot, candidateRoot, amplitudes = '0,10,20,40', seeds = '0:20']: string[]) {
  if (!baseRoot || !candidateRoot) throw Error('usage: compare-worlds.ts --omi86 <baseline root> <candidate root> [amplitudes] [seeds]');
  const baseline = load(baseRoot);
  const candidate = load(candidateRoot);
  const { world } = baseline;
  const initial = new Set([...Object.keys(world.factions), ...Object.keys(world.persons), ...Object.keys(world.regions)]);
  const newFactions = Object.keys(candidate.world.factions).filter((id) => !(id in world.factions));
  const newPeople = Object.keys(candidate.world.persons).filter((id) => !(id in world.persons));
  const newRegions = Object.keys(candidate.world.regions).filter((id) => !(id in world.regions));
  const added = new Set([...newFactions, ...newPeople, ...newRegions]);
  const scored = baseline.targets.targets.filter((t) => ['exact', 'partial', 'equivalent'].includes(t.tier));
  for (const target of scored) {
    if (JSON.stringify(target) !== JSON.stringify(candidate.targets.targets.find((t) => t.event_id === target.event_id))) {
      throw Error(`trace definition changed: ${target.event_id}`);
    }
  }
  if (JSON.stringify(baseline.reference.reference_facts) !== JSON.stringify(candidate.reference.reference_facts)) {
    throw Error('reference facts changed');
  }
  for (const amplitude of intList(amplitudes)) for (const seed of intList(seeds)) {
    const options = { worldSeed: seed, amplitude };
    const before = runWithNaming(world, { ...options, registry: baseline.registry });
    const after = runWithNaming(candidate.world, { ...options, registry: candidate.registry });
    if (before.first !== after.first || before.last !== after.last) throw Error('different run periods');
    const oldSubjects = existingSubjects(initial, added, before);
    const newSubjects = existingSubjects(initial, added, after);
    const oldView = comparable(before, oldSubjects);
    const newView = comparable(after, newSubjects);
    const oldTrace = assignTargets(before, baseline.targets);
    const newTrace = assignTargets(after, candidate.targets);
    const oldFacts = checkReferenceFacts(before.chronicle, baseline.reference, (m) => before.timeline.getStateAtMonth(m));
    const newFacts = checkReferenceFacts(after.chronicle, candidate.reference, (m) => after.timeline.getStateAtMonth(m));
    const compare = (id: string, a: boolean | undefined, b: boolean | undefined) => {
      if (a === undefined || b === undefined) throw Error(`missing verdict: ${amplitude}/${seed}/${id}`);
      return { id, before: a, after: b };
    };
    const controllers = [];
    for (let month = before.first; month <= before.last; month++) {
      for (const region of Object.keys(world.regions)) {
        const a = before.seriesStates[month].regions[region].controller;
        const b = after.seriesStates[month].regions[region].controller;
        if (JSON.stringify(normalize(a, oldView.ids)) !== JSON.stringify(normalize(b, newView.ids))) {
          controllers.push({ month, region, before: a, after: b });
        }
      }
    }
    const pairs = after.chronicle.flatMap((i) => interactions(i).flatMap(([from, to]) => {
      const direction = newSubjects.subjects.has(from) === newSubjects.subjects.has(to) ? null
        : newSubjects.subjects.has(from) ? 'existing_to_new' : 'new_to_existing';
      return direction ? [{ direction, from, to, month: i.month_index, kind: i.kind, outcome: i.outcome }] : [];
    }));
    const differences = {
      chronicle: firstDifference(oldView.chronicle, newView.chronicle),
      naming: firstDifference(oldView.naming, newView.naming),
      subjects: [...new Set([...oldSubjects.signatures.keys(), ...newSubjects.signatures.keys()])].filter((key) =>
        oldSubjects.signatures.get(key)?.length !== 1 || newSubjects.signatures.get(key)?.length !== 1),
      decisions: firstDifference(before.decisionLog.flatMap((d) => d.factions
        .filter((f) => oldSubjects.subjects.has(f.faction)).map((f) => normalize({ month: d.month_index, ...f }, oldView.ids))),
      after.decisionLog.flatMap((d) => d.factions
        .filter((f) => newSubjects.subjects.has(f.faction)).map((f) => normalize({ month: d.month_index, ...f }, newView.ids)))),
    };
    const events = after.chronicle.filter((i) => {
      const r = i.roles;
      return (i.kind === 'battle' && [
        ['azai', 'rokkaku'], ['asakura', 'wakasa-takeda'],
      ].some((pair) => pair.includes(String(r.attacker)) && pair.includes(String(r.defender))))
        || (i.kind === 'faction_extinct' && newFactions.includes(String(r.faction)))
        || (i.kind === 'person_died' && newPeople.includes(String(r.person)));
    }).map(({ month_index, kind, roles, outcome }) => ({ month: month_index, kind, roles, outcome }));
    const interactionSlots = (run: IntegrationResult, ids: ReadonlyMap<string, string>) => {
      const slots = new Map<string, { month: number; kind: string; actor: string; target: string; person: unknown }[]>();
      for (const i of run.chronicle) {
        if (i.kind === 'defection_failed') continue;
        for (const [actor, target] of interactions(i)) {
          const person = i.roles.person ?? null;
          const key = JSON.stringify(normalize([i.month_index, i.kind.split('_')[0], actor, person], ids));
          const list = slots.get(key) ?? [];
          list.push({ month: i.month_index, kind: i.kind, actor, target, person });
          slots.set(key, list);
        }
      }
      return slots;
    };
    const oldSlots = interactionSlots(before, oldView.ids);
    const newSlots = interactionSlots(after, newView.ids);
    const displaced = [...oldSlots].flatMap(([key, slots]) => slots.flatMap((old, index) => {
      const next = newSlots.get(key)?.[index];
      return next && oldSubjects.subjects.has(old.target) && !newSubjects.subjects.has(next.target)
        ? [{ ...next, before: old.target }] : [];
    }));
    const traces = scored.map((t) => {
      const assignment = compare(t.event_id, oldTrace[t.event_id]?.passed, newTrace[t.event_id]?.passed);
      return assignment.before && !assignment.after && 'pattern_id' in t && t.pattern_id
        ? { ...assignment, diagnostics: { before: before.diagnostics[t.pattern_id], after: after.diagnostics[t.pattern_id] } }
        : assignment;
    });
    console.log(JSON.stringify({
      amplitude, seed, controllers, differences, pairs, events, displaced,
      final: Object.fromEntries(newRegions.map((id) => [id, after.state.regions[id].controller])),
      azai: Object.entries(after.seriesStates).map(([month, s]) => [Number(month), s.factions.azai?.head]),
      traces,
      facts: Object.keys(oldFacts).map((id) => compare(id, oldFacts[id], newFacts[id])),
    }));
  }
}
