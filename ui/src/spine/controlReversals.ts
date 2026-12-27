/** #265: 採点とは独立した、全地域の月末支配往復の診断。 */
import data from '@data/national/spine.json';
import { regionLabel } from '../engine/integration/text.ts';

interface ControlObservation {
  first: number;
  last: number;
  controller(region: string, month: number): string | null;
}

export interface ControlReversal {
  controller: string | null;
  interimController: string | null;
  lostMonth: number;
  returnedMonth: number;
  months: number;
  n3bWarning: boolean | null;
}

export const SHORT_RETURN_MONTHS = 12;

// allowed は背骨の支配系項目の地域集合と一致する（spineData.test.ts）。
// N3b の発報条件はここでは使わず、対象地域かどうかのみを区別する。
export function controlReversalDiagnostics(o: ControlObservation, regionIds: readonly string[],
  signals?: readonly { code: string; region: string | null; month: number }[]) {
  const key = (region: string, month: number) => JSON.stringify([region, month]);
  // 複数の採点項目が同じ警告を出すことがあっても、地域×月の観測は1回。
  const warningKeys = signals === undefined ? null : new Set(signals
    .filter(s => s.code === 'N3b' && s.region !== null).map(s => key(s.region!, s.month)));
  const regions = [...new Set(regionIds)].sort().map(region => {
    const changes = [{ month: o.first - 1, controller: o.controller(region, o.first - 1) }];
    const reversals: ControlReversal[] = [];
    for (let month = o.first; month <= o.last; month++) {
      const controller = o.controller(region, month);
      const previous = changes.at(-1)!;
      if (controller === previous.controller) continue;
      const beforePrevious = changes.at(-2);
      if (beforePrevious && controller === beforePrevious.controller) {
        reversals.push({ controller, interimController: previous.controller,
          lostMonth: previous.month, returnedMonth: month, months: month - previous.month,
          n3bWarning: warningKeys === null ? null : warningKeys.has(key(region, month)) });
      }
      changes.push({ month, controller });
    }
    return { region, n3bScope: Object.hasOwn(data.negative_signals.allowed, region),
      returns: reversals.length, shortReturns: reversals.filter(r => r.months <= SHORT_RETURN_MONTHS).length,
      warningOverlap: warningKeys === null ? null : reversals.filter(r => r.n3bWarning).length,
      shortWarningOverlap: warningKeys === null ? null : reversals.filter(r => r.n3bWarning && r.months <= SHORT_RETURN_MONTHS).length,
      reversals };
  });
  const sum = (key: 'returns' | 'shortReturns', scope?: boolean) => regions
    .filter(r => scope === undefined || r.n3bScope === scope).reduce((n, r) => n + r[key], 0);
  const warningOverlap = regions.reduce((n, r) => n + (r.warningOverlap ?? 0), 0);
  const shortWarningOverlap = regions.reduce((n, r) => n + (r.shortWarningOverlap ?? 0), 0);
  return {
    first: o.first, last: o.last, shortReturnMonths: SHORT_RETURN_MONTHS,
    regionCount: regions.length, n3bScopeRegionCount: regions.filter(r => r.n3bScope).length,
    returns: sum('returns'), shortReturns: sum('shortReturns'),
    inScopeReturns: sum('returns', true), inScopeShortReturns: sum('shortReturns', true),
    outOfScopeReturns: sum('returns', false), outOfScopeShortReturns: sum('shortReturns', false),
    existingWarnings: warningKeys === null ? null : {
      count: warningKeys.size, overlap: warningOverlap, shortOverlap: shortWarningOverlap,
      nonoverlap: sum('returns') - warningOverlap, shortNonoverlap: sum('shortReturns') - shortWarningOverlap,
      unmatchedWarnings: warningKeys.size - warningOverlap,
    },
    regions,
  };
}

export type ControlReversalDiagnostics = ReturnType<typeof controlReversalDiagnostics>;

/** Markdown は往復ありの地域に絞る。0件の地域は省略数を表示し、JSON に残す。 */
export function formatControlReversals(d: ControlReversalDiagnostics): string[] {
  const hits = d.regions.filter(r => r.returns > 0);
  const none = d.regionCount - hits.length;
  return [
    '開始直前と月末の支配を連続値ごとに圧縮して A→B→A を数える（無支配も1つの値）。短期は A を失った月から戻る月まで12か月以内。同月中だけの往復は見えない。',
    '採点とは別の観測値であり、史実との不一致を示すものではない。N3b の発報条件とは別に、1回の往復から数える。国と局地拠点が混在する。', '',
    `全 ${d.regionCount} 地域中、既存 N3b 対象 ${d.n3bScopeRegionCount}、対象外 ${d.regionCount - d.n3bScopeRegionCount}。`,
    `全国の往復 ${d.returns} 件（短期 ${d.shortReturns} 件）。`,
    `N3b 対象地域 ${d.inScopeReturns} 件（短期 ${d.inScopeShortReturns} 件）、対象外地域 ${d.outOfScopeReturns} 件（短期 ${d.outOfScopeShortReturns} 件）。`, '',
    ...(d.existingWarnings ? [
      `実際の既存 N3b 警告（地域×月を重複除外）との重複 ${d.existingWarnings.overlap} 件（短期 ${d.existingWarnings.shortOverlap} 件）、非重複 ${d.existingWarnings.nonoverlap} 件（短期 ${d.existingWarnings.shortNonoverlap} 件）。`,
      `既存警告 ${d.existingWarnings.count} 件中、往復観測との対応を確認できない警告 ${d.existingWarnings.unmatchedWarnings} 件。`, '',
    ] : ['実際の既存 N3b 警告との照合は未観測。', '']),
    ...(hits.length ? [
      '| 地域 | 既存 N3b 対象 | 往復件数 | 短期件数 | 警告と重複 | 警告と非重複 |',
      '| --- | --- | --- | --- | --- | --- |',
      ...hits.map(r => {
        const label = regionLabel(r.region);
        return `| ${label === r.region ? r.region : label + ' (' + r.region + ')'} | ${r.n3bScope ? '対象' : '対象外'} | ${r.returns} | ${r.shortReturns} | ${r.warningOverlap ?? '未照合'} | ${r.warningOverlap === null ? '未照合' : r.returns - r.warningOverlap} |`;
      }),
      '',
      `往復0件の ${none} 地域は表から省略。`,
    ] : [d.regionCount === 0 ? '観測対象地域なし。' : '往復の該当なし（全地域0件）。']),
    '',
  ];
}
