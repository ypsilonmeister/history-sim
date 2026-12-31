/** #440 計画の件数を数える。同じ計画で複数回出兵しても窓ごとに1件。 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

type Month = { held: boolean; donorLost: boolean; launched: boolean; battle?: string; field?: string };
type Plan = {
  start: number; reason?: string; men: number; cargo: number; cost: number; follow: Month[];
};
type Run = { mode: string; last: number; plans: Plan[] };

function summarize({ mode, last, plans }: Run) {
  const reasons = new Map<string, number>();
  for (const p of plans) {
    const reason = p.reason ?? 'unfinished';
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    assert.equal(p.follow.length, Math.min(24, last - p.start + 1), `${mode} の ${p.start} 開始計画の観測月数`);
  }
  const sum = (key: 'men' | 'cargo' | 'cost') => plans.reduce((n, p) => n + p[key], 0);
  const windows = [1, 3, 6, 12, 24].map(months => {
    const rows = plans.filter(p => p.follow.length >= months).map(p => p.follow.slice(0, months));
    const count = (test: (row: Month[]) => boolean) => rows.filter(test).length;
    return {
      months, eligible: rows.length,
      launched: count(row => row.some(m => m.launched)),
      won: count(row => row.some(m => m.field === 'attacker_victory')),
      occupied: count(row => row.some(m => m.battle === 'occupied')),
      gained: count(row => row.some(m => m.held)),
      // 初支配から窓の末尾まで一度も失っていない。再獲得を含む末尾支配は別に数える。
      retained: count(row => {
        const first = row.findIndex(m => m.held);
        return first >= 0 && row.slice(first).every(m => m.held);
      }),
      heldAtEnd: count(row => row[months - 1].held),
      donorLost: count(row => row.some(m => m.donorLost)),
    };
  });
  return {
    mode, plans: plans.length, men: sum('men'), cargo: sum('cargo'), cost: sum('cost'),
    reasons: Object.fromEntries(reasons), windows,
  };
}

export function main(files: string[]) {
  assert(files.length, '計測結果の JSON ファイルを指定してください');
  const runs = files.flatMap(file => {
    const data: { runs: Run[] } = JSON.parse(readFileSync(file, 'utf8'));
    return data.runs;
  });
  console.log(JSON.stringify({ runs: runs.map(summarize) }));
}
