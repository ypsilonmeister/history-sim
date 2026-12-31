import { describe, expect, it } from 'vitest';
import type { Incident, Intervention } from '../engine/incident/index.ts';
import { foldMonthShifts, isSameOutcome, summarizeOutcome, type OutcomeState } from './outcomeView.ts';

const faction = (head: string | null, exists = true) => ({ head, exists });
const person = (name: string, house: string, alive = true) => ({ name, faction: house, alive });
const region = (controller: string | null) => ({ controller });
const state = (patch: { factions?: object; persons?: object; regions?: object } = {}) => ({
  factions: { takeda: faction('shingen'), imagawa: faction('yoshimoto'), ...patch.factions },
  persons: {
    shingen: person('武田信玄', 'takeda'), yoshinobu: person('武田義信', 'takeda'), yoshimoto: person('今川義元', 'imagawa'),
    ...patch.persons,
  },
  regions: { kai: region('takeda'), suruga: region('imagawa'), ...patch.regions },
}) as unknown as OutcomeState;

const kill: Intervention = { kind: 'kill_person', month_index: 1, person_id: 'shingen' };

describe('summarizeOutcome', () => {
  it('同じ盤面は違いなし', () => {
    expect(isSameOutcome(summarizeOutcome(state(), state(), [kill]))).toBe(true);
  });

  it('当主の交代・生死・支配を、手を入れた家から先に出す', () => {
    const now = state({
      factions: { takeda: faction('yoshinobu') },
      persons: { shingen: person('武田信玄', 'takeda', false) },
      regions: { suruga: region('takeda') },
    });
    expect(summarizeOutcome(state(), now, [kill])).toStrictEqual({
      houses: ['武田家の当主が武田義信（手を入れなければ武田信玄）'],
      lands: [
        '武田家の支配 2（手を入れなければ 1）｜持つ: 駿河',
        '今川家の支配 0（手を入れなければ 1）｜持たない: 駿河',
      ],
      people: ['武田信玄が死亡（手を入れなければ生存）'],
    });
  });

  it('家の断絶と存続を分けて書き、断絶した家の当主は並べない', () => {
    const gone = state({ factions: { imagawa: faction(null, false) } });
    expect(summarizeOutcome(state(), gone, []).houses).toStrictEqual(['今川家が断絶（手を入れなければ存続）']);
    expect(summarizeOutcome(gone, state(), []).houses).toStrictEqual(['今川家が存続（手を入れなければ断絶）']);
  });
});

describe('foldMonthShifts', () => {
  const incident = (id: string, month: number, place: string) => ({
    incident_id: id, month_index: month, kind: 'battle', region_id: place, roles: { attacker: 'takeda', defender: 'imagawa' },
  }) as unknown as Incident;

  it('時期だけが違う出来事は1組ずつ畳み、残りはそのまま出す', () => {
    const folded = foldMonthShifts({
      added: [incident('a1', 5, 'suruga'), incident('a2', 6, 'suruga')],
      removed: [incident('r1', 4, 'suruga'), incident('r2', 4, 'kai')],
      changed: [],
    });
    expect(folded.shifted).toBe(1);
    expect(folded.added.map((i) => i.incident_id)).toStrictEqual(['a2']);
    expect(folded.removed.map((i) => i.incident_id)).toStrictEqual(['r2']);
  });
});
