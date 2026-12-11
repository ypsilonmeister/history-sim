import { strict as assert } from 'node:assert';

interface Episode {
  source: 'initial' | 'damage';
  damageMonth: number | null;
  firstRecovery: number | null;
  recoveryMonths: number;
}

export class RecoveryHistory {
  peak: number;
  readonly completed: ReturnType<RecoveryHistory['measure']>[] = [];
  readonly bands = { atLeast36: [] as number[][], over60: [] as number[][] };
  private active: Episode | null;

  constructor(private value: number) {
    this.peak = value;
    this.active = value > 0 ? this.episode(null) : null;
  }

  private episode(month: number | null): Episode {
    return { source: month === null ? 'initial' : 'damage', damageMonth: month,
      firstRecovery: null, recoveryMonths: 0 };
  }

  private measure(episode: Episode, month: number, complete: boolean) {
    const months = episode.firstRecovery === null ? null : month - episode.firstRecovery + 1;
    return { ...episode, through: month, complete, months,
      pausedMonths: months === null ? null : months - episode.recoveryMonths };
  }

  change(month: number, before: number, after: number): void {
    assert.equal(this.value, before);
    this.value = after;
    if (after > before) this.active = this.episode(month);
    if (after >= before) return;

    const episode = this.active!;
    episode.firstRecovery ??= month;
    episode.recoveryMonths++;
    if (after === 0) {
      this.completed.push(this.measure(episode, month, true));
      this.active = null;
    }
  }

  monthEnd(month: number, value: number): void {
    assert.equal(this.value, value);
    this.peak = Math.max(this.peak, value);
    for (const band of ['atLeast36', 'over60'] as const) {
      if (band === 'atLeast36' ? value < 36 : value <= 60) continue;
      const ranges = this.bands[band];
      const last = ranges.at(-1);
      if (last?.[1] === month - 1) last[1] = month;
      else ranges.push([month, month]);
    }
  }

  report(through: number) {
    return { peak: this.peak, bands: this.bands, completed: this.completed,
      ongoing: this.active && this.measure(this.active, through, false) };
  }
}
