import { describe, expect, it } from 'vitest';
import nationalWorldData from '@data/national/world_1560.json';
import owariWorldData from '@data/owari/world_1552.json';
import {
  buildLayerAConfig,
  countStaticUnknown,
  stripWeakPassageEdges,
  summarizeDynamicUnknown,
  WEAK_PASSAGE_EDGES,
} from '../../scripts/measure-route.ts';
import { type DecisionLogEntry, type State } from '../engine/incident/index.ts';
import { routeOf } from '../engine/incident/terrain.ts';
import { runNational } from './observe.ts';
import { score } from './score.ts';

const nationalWorld = nationalWorldData as unknown as State;
const owariWorld = owariWorldData as unknown as State;

describe('層A 単独計測ヘルパー（Issue #221）', () => {
  it('buildLayerAConfig は層C=1・層B=0 を固定し、層A のみ切り替える', () => {
    const off = buildLayerAConfig(false);
    const on = buildLayerAConfig(true);
    expect(off.PROVISIONAL_VACANCY_CLOSED).toBe(1);
    expect(on.PROVISIONAL_VACANCY_CLOSED).toBe(1);
    expect(off.ROUTE_PASSAGE_ENABLED).toBe(0);
    expect(on.ROUTE_PASSAGE_ENABLED).toBe(1);
    for (const cfg of [off, on]) {
      expect(cfg.TARGET_RESOURCE_WEIGHT).toBe(0);
      expect(cfg.TARGET_POSITION_WEIGHT).toBe(0);
      expect(cfg.TARGET_COST_WEIGHT).toBe(0);
    }
    expect(buildLayerAConfig(true, 0).LORD_KILL_ENABLED).toBe(0);
    expect(buildLayerAConfig(true, 1).LORD_KILL_ENABLED).toBe(1);
  });

  it('stripWeakPassageEdges は元入力を変更せず、3弱辺の両方向のみ欠測化し対称性を保つ', () => {
    const before = structuredClone(nationalWorld);
    const stripped = stripWeakPassageEdges(nationalWorld);

    // 元入力は不変
    expect(nationalWorld).toEqual(before);

    // 3弱辺は両方向ともキー削除（障害はすべて none のため）・routeOf は unknown
    for (const [a, b] of WEAK_PASSAGE_EDGES) {
      expect(stripped.regions[a].crossings?.[b]).toBeUndefined();
      expect(stripped.regions[b].crossings?.[a]).toBeUndefined();
      expect(routeOf(stripped.regions, a, b)).toBe('unknown');
      expect(routeOf(stripped.regions, b, a)).toBe('unknown');
    }

    // 残す2辺は障害・格とも不変
    expect(stripped.regions.kozuke_west.crossings?.shinano_south).toEqual({ obstacle: 'pass', route: 'mountain_road' });
    expect(stripped.regions.shinano_south.crossings?.kozuke_west).toEqual({ obstacle: 'pass', route: 'mountain_road' });
    expect(stripped.regions.echigo.crossings?.shinano_north).toEqual({ obstacle: 'none', route: 'mountain_road' });
    expect(stripped.regions.shinano_north.crossings?.echigo).toEqual({ obstacle: 'none', route: 'mountain_road' });

    // 隣接は変わらない
    expect(Object.keys(stripped.regions)).toEqual(Object.keys(nationalWorld.regions));
    for (const id of Object.keys(nationalWorld.regions)) {
      expect(stripped.regions[id].neighbors).toEqual(nationalWorld.regions[id].neighbors);
    }

    // 障害が none でない辺は障害文字列へ戻る（合成ケース）
    const synth = structuredClone(nationalWorld);
    synth.regions.kozuke_west.crossings!.shinano_south = { obstacle: 'pass', route: 'mountain_road' };
    const synthStripped = stripWeakPassageEdges(synth, [['kozuke_west', 'shinano_south']]);
    expect(synthStripped.regions.kozuke_west.crossings!.shinano_south).toBe('pass');
    expect(synthStripped.regions.shinano_south.crossings!.kozuke_west).toBe('pass');
  });

  it('countStaticUnknown は全国 146/152・感度分析 149/152・尾張 14/14 を返す', () => {
    const nat = countStaticUnknown(nationalWorld);
    expect(nat).toEqual({ unknown: 146, total: 152, rate: 146 / 152 });

    const sens = countStaticUnknown(stripWeakPassageEdges(nationalWorld));
    expect(sens).toEqual({ unknown: 149, total: 152, rate: 149 / 152 });

    const owari = countStaticUnknown(owariWorld);
    expect(owari).toEqual({ unknown: 14, total: 14, rate: 1 });

    const empty = { regions: {} } as unknown as State;
    expect(countStaticUnknown(empty)).toEqual({ unknown: 0, total: 0, rate: null });
  });

  it('summarizeDynamicUnknown は invade を分母・route_unknown===true を分子として合算する', () => {
    const logs: DecisionLogEntry[] = [
      {
        month_index: 100,
        factions: [
          { faction: 'a', reason: 'invade', route_unknown: true },
          { faction: 'b', reason: 'invade' },
          { faction: 'c', reason: 'below_threshold', route_unknown: true },
          { faction: 'd', reason: 'no_candidate' },
        ],
      },
      {
        month_index: 101,
        factions: [
          { faction: 'a', reason: 'invade', route_unknown: true },
          { faction: 'b', reason: 'invade', route_unknown: true },
          { faction: 'e' },
        ],
      },
    ];
    expect(summarizeDynamicUnknown(logs, true)).toEqual({
      invade_count: 4,
      unknown_count: 3,
      rate: 0.75,
    });
    expect(summarizeDynamicUnknown(logs, false)).toEqual({
      invade_count: 4,
      unknown_count: null,
      rate: null,
    });
    expect(summarizeDynamicUnknown([], true)).toEqual({
      invade_count: 0,
      unknown_count: 0,
      rate: null,
    });
    expect(summarizeDynamicUnknown([], false)).toEqual({
      invade_count: 0,
      unknown_count: null,
      rate: null,
    });
  });

  it('runNational の層A省略と明示 OFF は一致する', () => {
    const omitted = score(runNational(true));
    const explicitOff = score(runNational(true, false));
    expect(explicitOff).toEqual(omitted);
  }, 120000);
});
