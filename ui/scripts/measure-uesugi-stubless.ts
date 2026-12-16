/**
 * 上杉の仮勢力（stub）を外した世界と基準を比べる試走（Issue #87、§11-33）。
 * 使い方: node scripts/run-ts.mjs scripts/measure-uesugi-stubless.ts <base|stubless> [振幅,区切り] [シード数] [設定のJSON] [シード開始]
 * 候補 G（§11-20 の前線抑制を実勢力へ一般化）はエンジンの改変が要るので、手順を docs/UESUGI_87.md に書く。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { IncidentConfig, type State } from '../src/engine/incident/index.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { getWorld } from '../src/data/worlds.ts';
import { assignTargets, parseTraceTargets } from '../src/engine/integration/trace.ts';
import targetData from '@data/national/trace_targets.json';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const WEST = ['mikawa', 'owari', 'mino'];
const AWAY = [...WEST, 'suruga'];
const END = 1562 * 12 + 12;
const ym = (m: number) => `${Math.floor((m - 1) / 12)}-${String(((m - 1) % 12) + 1).padStart(2, '0')}`;

export function main(argv: string[]) {
  const variant = argv[0] ?? 'base';
  const amps = (argv[1] ?? '0').split(',').map(Number);
  const nSeeds = Number(argv[2] ?? 20);
  const config = new IncidentConfig(JSON.parse(argv[3] ?? '{}'));
  const firstSeed = Number(argv[4] ?? 0);
  const base = JSON.parse(readFileSync(`${ROOT}/data/national/world_1560.json`, 'utf8'));
  const w = structuredClone(base);
  if (variant === 'stubless') delete w.factions.uesugi.stub;
  w.period.end = [1562, 12];
  const spec = getWorld('national_1560')!;
  const targets = parseTraceTargets(targetData);
  for (const amplitude of amps) {
    const summary = { westInv: 0, westMoves: 0, westHeld: 0, kawa: 0, kawaRef: 0, kenshinDead: 0, echigoLost: 0 };
    for (let worldSeed = firstSeed; worldSeed < firstSeed + nSeeds; worldSeed++) {
      const r = runWithNaming(structuredClone(w) as State, { worldSeed, amplitude, config, registry: spec.registry });
      const ch = r.chronicle;
      const ues = ch.filter((i) => i.kind === 'invasion_launched' && i.roles.attacker === 'uesugi').map((i) => `${ym(i.month_index)}>${i.region_id}`);
      const uesInvaded = ch.filter((i) => i.kind === 'invasion_launched' && i.roles.defender === 'uesugi').map((i) => `${ym(i.month_index)}:${i.roles.attacker}`);
      const battles = ch.filter((i) => i.kind === 'battle' && (i.roles.attacker === 'uesugi' || i.roles.defender === 'uesugi')).map((i) => `${ym(i.month_index)}@${i.region_id}:${i.roles.attacker}>${i.roles.defender}=${i.outcome.result ?? i.outcome.winner ?? ''}`);
      const moves = ch.filter((i) => i.month_index <= END && AWAY.includes(i.region_id!) && ((i.kind === 'invasion_launched' && i.roles.attacker === 'takeda') || (i.kind === 'infiltration_started' && i.roles.actor === 'takeda')));
      const held = WEST.filter((x) => r.state.regions[x].controller === 'takeda');
      const kawaBattle = ch.some((i) => i.kind === 'battle' && i.region_id === 'shinano_north' && i.roles.attacker === 'uesugi' && i.roles.defender === 'takeda' && i.month_index >= 18740 && i.month_index <= 18742);
      const a = assignTargets(r, targets)['evt-1561-kawanakajima4'];
      const kdead = ch.find((i) => i.kind === 'person_died' && i.roles.person === 'uesugi-kenshin');
      if (moves.some((i) => i.kind === 'invasion_launched')) summary.westInv++;
      if (moves.length) summary.westMoves++;
      if (held.length) summary.westHeld++;
      if (a?.passed) summary.kawa++;
      if (kawaBattle) summary.kawaRef++;
      if (kdead) summary.kenshinDead++;
      if (r.state.regions.echigo.controller !== 'uesugi') summary.echigoLost++;
      if (worldSeed < firstSeed + 4 || amplitude === 0 && worldSeed < 20 && nSeeds <= 3) {
        console.log(`amp${amplitude} s${worldSeed} ues_launch=[${ues.join(' ')}] vs_ues=[${uesInvaded.slice(0, 6).join(' ')}] battles=[${battles.slice(0, 6).join(' ')}] kawa=${a?.passed} kdead=${kdead ? ym(kdead.month_index) + ':' + kdead.outcome.reason : '-'} westHeld=${held} westMoves=${moves.map((i) => ym(i.month_index) + i.kind[0] + i.region_id).join(',')} echigo=${r.state.regions.echigo.controller}`);
      }
    }
    console.log(`SUMMARY ${variant} amp${amplitude} n=${nSeeds}`, JSON.stringify(summary));
  }
}
