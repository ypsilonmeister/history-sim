import { expect, it } from 'vitest';
import { RecoveryHistory } from '../../scripts/war-society-recovery.ts';

it('回復完了と同月の再被害を別々に記録する', () => {
  const history = new RecoveryHistory(1);
  history.change(12, 1, 0);
  history.change(12, 0, 10);
  history.monthEnd(12, 10);
  history.change(13, 10, 9);
  history.monthEnd(13, 9);
  history.monthEnd(14, 9);

  expect(history.report(14)).toMatchObject({
    peak: 10,
    completed: [{ source: 'initial', firstRecovery: 12, through: 12, months: 1, pausedMonths: 0 }],
    ongoing: { source: 'damage', damageMonth: 12, firstRecovery: 13, months: 2, pausedMonths: 1 },
  });
});

it('初期荒廃をピークに含め、閾値は月末値だけで判定する', () => {
  const history = new RecoveryHistory(36);
  history.change(12, 36, 35);
  history.monthEnd(12, 35);
  expect(history.report(12)).toMatchObject({
    peak: 36,
    bands: { atLeast36: [], over60: [] },
    ongoing: { source: 'initial', firstRecovery: 12, complete: false },
  });
});

it('回復中の再被害で起点を取り直し、閾値の連続区間を記録する', () => {
  const history = new RecoveryHistory(61);
  history.monthEnd(12, 61);
  history.change(13, 61, 60);
  history.monthEnd(13, 60);
  history.change(14, 60, 65);
  history.monthEnd(14, 65);
  history.change(15, 65, 64);
  history.monthEnd(15, 64);
  expect(history.report(15)).toMatchObject({
    bands: { atLeast36: [[12, 15]], over60: [[12, 12], [14, 15]] },
    completed: [],
    ongoing: { damageMonth: 14, firstRecovery: 15, months: 1 },
  });
});
