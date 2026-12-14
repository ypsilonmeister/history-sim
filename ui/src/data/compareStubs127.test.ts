/** compare-stubs127.ts の単体テスト（Issue #90 V6: 状態差・予定外の当主・中断の検出）。 */
import { describe, expect, it } from 'vitest';
import {
  compareRuns,
  monthProjectionMatches,
  parseExpectedHeads,
  type MonthProjection,
} from '../../scripts/compare-stubs127';
import type { IntegrationResult } from '../engine/integration/runner';

function fakeRun(opts: {
  months: Record<number, { regions: Record<string, [string | null, string | null]>; factions: Record<string, [string, string | null]> }>;
  chronicle?: unknown[];
  matches?: unknown[];
  aborted?: boolean;
}): IntegrationResult {
  const keys = Object.keys(opts.months).map(Number).sort((a, b) => a - b);
  return {
    first: keys[0],
    last: keys[keys.length - 1],
    chronicle: (opts.chronicle ?? []) as any,
    namingReport: { matches: (opts.matches ?? []) as any } as any,
    abortedOnInvariantViolation: opts.aborted ?? false,
    timeline: {
      getStateAtMonth(m: number) {
        const entry = opts.months[m];
        return {
          regions: Object.fromEntries(
            Object.entries(entry.regions).map(([id, [controller, occupier]]) => [id, { controller, occupier }]),
          ),
          factions: Object.fromEntries(
            Object.entries(entry.factions).map(([id, [status, head]]) => [id, { status, head }]),
          ),
        } as any;
      },
    } as any,
  } as IntegrationResult;
}

describe('compare-stubs127（Issue #90 V6）', () => {
  const baseMonth: MonthProjection = {
    regions: [['aki', 'mori', null], ['omi_north', 'azai', null]],
    factions: [['azai', 'active', 'azai-hisamasa'], ['mori', 'active', null], ['amago', 'active', null]],
  };

  it('引数なし（expectedHeads 空）は従来どおり全勢力の status/head の完全一致を求める', () => {
    expect(parseExpectedHeads(null)).toEqual({});
    expect(monthProjectionMatches(baseMonth, structuredClone(baseMonth))).toBe(true);
    const withHead: MonthProjection = {
      ...structuredClone(baseMonth),
      factions: [['azai', 'active', 'azai-hisamasa'], ['mori', 'active', 'mori-takamoto'], ['amago', 'active', null]],
    };
    expect(monthProjectionMatches(baseMonth, withHead)).toBe(false);
  });

  it('--expect-head 指定勢力は「基準 null・候補 指定当主」で一致し、status 差や予定外の当主を検出する', () => {
    const expected = parseExpectedHeads('mori=mori-takamoto,amago=amago-haruhisa');
    const candOk: MonthProjection = {
      regions: [['aki', 'mori', null], ['omi_north', 'azai', null]],
      factions: [
        ['azai', 'active', 'azai-hisamasa'],
        ['mori', 'active', 'mori-takamoto'],
        ['amago', 'active', 'amago-haruhisa'],
      ],
    };
    expect(monthProjectionMatches(baseMonth, candOk, expected)).toBe(true);

    // 状態差（status 差）を検出
    const candStatusDiff: MonthProjection = {
      ...structuredClone(candOk),
      factions: [
        ['azai', 'active', 'azai-hisamasa'],
        ['mori', 'extinct', 'mori-takamoto'],
        ['amago', 'active', 'amago-haruhisa'],
      ],
    };
    expect(monthProjectionMatches(baseMonth, candStatusDiff, expected)).toBe(false);

    // 予定外の当主交代（隆元 → 輝元）を検出
    const candUnexpectedHead: MonthProjection = {
      ...structuredClone(candOk),
      factions: [
        ['azai', 'active', 'azai-hisamasa'],
        ['mori', 'active', 'mori-terumoto'],
        ['amago', 'active', 'amago-haruhisa'],
      ],
    };
    expect(monthProjectionMatches(baseMonth, candUnexpectedHead, expected)).toBe(false);

    // 基準が null 以外の月に候補が予定当主でも不一致として検出
    const baseNonNull: MonthProjection = {
      ...structuredClone(baseMonth),
      factions: [
        ['azai', 'active', 'azai-hisamasa'],
        ['mori', 'active', 'mori-motonari'],
        ['amago', 'active', null],
      ],
    };
    expect(monthProjectionMatches(baseNonNull, candOk, expected)).toBe(false);

    // 地域差を検出
    const candRegionDiff: MonthProjection = {
      ...structuredClone(candOk),
      regions: [['aki', 'mori', null], ['omi_north', 'rokkaku', null]],
    };
    expect(monthProjectionMatches(baseMonth, candRegionDiff, expected)).toBe(false);
  });

  it('compareRuns は状態差・予定外の当主交代・不変条件違反による中断をすべて不合格として検出する', () => {
    const regions = ['aki', 'omi_north'];
    const factions = ['azai', 'mori', 'amago'];
    const expected = { mori: 'mori-takamoto', amago: 'amago-haruhisa' };

    const b = fakeRun({
      months: {
        18725: { regions: { aki: ['mori', null], omi_north: ['azai', null] }, factions: { azai: ['active', 'azai-hisamasa'], mori: ['active', null], amago: ['active', null] } },
        18726: { regions: { aki: ['mori', null], omi_north: ['azai', null] }, factions: { azai: ['active', 'azai-hisamasa'], mori: ['active', null], amago: ['active', null] } },
      },
    });
    const cOk = fakeRun({
      months: {
        18725: { regions: { aki: ['mori', null], omi_north: ['azai', null] }, factions: { azai: ['active', 'azai-hisamasa'], mori: ['active', 'mori-takamoto'], amago: ['active', 'amago-haruhisa'] } },
        18726: { regions: { aki: ['mori', null], omi_north: ['azai', null] }, factions: { azai: ['active', 'azai-hisamasa'], mori: ['active', 'mori-takamoto'], amago: ['active', 'amago-haruhisa'] } },
      },
    });
    expect(compareRuns(b, cOk, regions, factions, expected)).toMatchObject({
      ok: true, projectionSame: true, chronicleSame: true, namingSame: true, abortedAny: false, first_diff_month: null,
    });

    // 中断（候補側で abortedOnInvariantViolation=true）を検出
    const cAborted = fakeRun({
      months: {
        18725: { regions: { aki: ['mori', null], omi_north: ['azai', null] }, factions: { azai: ['active', 'azai-hisamasa'], mori: ['active', 'mori-takamoto'], amago: ['active', 'amago-haruhisa'] } },
        18726: { regions: { aki: ['mori', null], omi_north: ['azai', null] }, factions: { azai: ['active', 'azai-hisamasa'], mori: ['active', 'mori-takamoto'], amago: ['active', 'amago-haruhisa'] } },
      },
      aborted: true,
    });
    expect(compareRuns(b, cAborted, regions, factions, expected)).toMatchObject({
      ok: false, aborted: [false, true], abortedAny: true,
    });

    // 2か月目の予定外当主交代を検出
    const cHeadShift = fakeRun({
      months: {
        18725: { regions: { aki: ['mori', null], omi_north: ['azai', null] }, factions: { azai: ['active', 'azai-hisamasa'], mori: ['active', 'mori-takamoto'], amago: ['active', 'amago-haruhisa'] } },
        18726: { regions: { aki: ['mori', null], omi_north: ['azai', null] }, factions: { azai: ['active', 'azai-hisamasa'], mori: ['active', 'mori-takamoto'], amago: ['active', 'amago-yoshihisa'] } },
      },
    });
    expect(compareRuns(b, cHeadShift, regions, factions, expected)).toMatchObject({
      ok: false, projectionSame: false, first_diff_month: 18726,
    });
  });
});
