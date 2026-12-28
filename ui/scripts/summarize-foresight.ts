// 振幅20のシードごとに合格項目と出兵数を比較する。実行法は #226 の foresight 記録。
import { readFileSync } from 'node:fs';

const fields = ['passed', 'trace', 'facts'] as const;
type Result = Record<typeof fields[number], string[]> & { launches: number };
type Pair = { seed: number; base: Result; damage: Result };
type Recovery = { mode: string; spread: Result[] };

export function compareSeeds(first: Pair[], recovery: Recovery[], extended: Pair[]) {
  const guarded = recovery.find(r => r.mode === 'damage')?.spread;
  if (first.length !== 5 || guarded?.length !== 5 || first.some((r, i) => r.seed !== i)) {
    throw new Error('シード0〜4の無補正と疲弊込みの走行が必要');
  }
  // 最初の5件の first.damage は疲弊を見込まない試行。ここでは recovery の同じシードを使う。
  const pairs = first.map(({ seed, base }) => ({ seed, base, damage: guarded[seed] }))
    .concat(extended).sort((a, b) => a.seed - b.seed);
  if (pairs.length !== 20 || pairs.some((r, i) => r.seed !== i)) {
    throw new Error('シード0〜19が重複なく必要');
  }
  const differences = pairs.flatMap(({ seed, base, damage }) => fields.flatMap(field => {
    const lost = base[field].filter(id => !damage[field].includes(id));
    const gained = damage[field].filter(id => !base[field].includes(id));
    return lost.length || gained.length ? [{ seed, field, lost, gained }] : [];
  }));
  const changedLaunches = pairs.filter(r => r.base.launches !== r.damage.launches).map(r => r.seed);
  return { seeds: pairs.length, differences, changedLaunches };
}

export function main([spread, recovery, ...extended]: string[]) {
  const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
  console.log(JSON.stringify(compareSeeds(read(spread), read(recovery), extended.flatMap(read))));
}
