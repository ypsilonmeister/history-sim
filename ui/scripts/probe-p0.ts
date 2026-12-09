import { readFileSync } from 'node:fs';
import { runWithNaming } from '../src/engine/integration/runner.ts';
export function main(args: string[]) {
const [file, amp = '0', nobuStat = ''] = args;
const out: any[] = [];
for (const s of [20,21,22,23,24]) {
  const w = JSON.parse(readFileSync(file, 'utf-8'));
  if (nobuStat) for (const k of ['leadership','valor','intellect']) w.persons['oda-nobunaga'].stats[k] = Number(nobuStat);
  const r: any = runWithNaming(w, { worldSeed: s, amplitude: Number(amp), catchInvariantErrors: true } as any);
  const b = r.chronicle.filter((i: any) => /battle|march|invasion/.test(i.kind) || i.kind==='person_died').slice(0,4)
    .map((i: any) => `${i.kind}@${i.month_index}:${JSON.stringify(i.outcome).slice(0,110)}`);
  out.push(`seed${s}: ${b.join(' | ')}`);
}
console.log(out.join('\n'));
}
