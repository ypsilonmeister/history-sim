/** 全員の能力値を同じ規則で揺らし、背骨の合格の崩れやすさを見る（#264）。使い方は npm run shake -- --help */
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { worlds } from '../src/data/worlds.ts';
import { RULE_VERSION } from '../src/engine/incident/index.ts';
import { emit, intList, table } from './cli-common.ts';
import { nationalFingerprints, scoreNationalPoint } from './sweep-params.ts';

export const STATS = ['leadership', 'valor', 'intellect', 'politics', 'loyalty', 'ambition'] as const;
export interface Change { person: string; stat: string; from: number; to: number }
type Persons = Record<string, { stats: Record<string, number> }>;

/** 人物・能力・シードだけで決まるずれを加える。変わらない値は返さない。 */
export function shakeChanges(persons: Persons, size: number, seed: number, stats: readonly string[] = STATS): Change[] {
  return Object.keys(persons).sort().flatMap((person) => stats.flatMap((stat) => {
    const from = persons[person].stats[stat];
    const roll = createHash('sha256').update(`ab|${seed}|${person}|${stat}`).digest().readUInt32BE(0);
    const to = Math.max(1, Math.min(100, from + (roll % (2 * size + 1)) - size));
    return to === from ? [] : [{ person, stat, from, to }];
  }));
}

/** ddmin。fails を満たし、どの1つを除いても満たさなくなる部分集合を返す。 */
export function minimalCause<T>(all: T[], fails: (subset: T[]) => boolean): T[] {
  if (!fails(all)) throw new Error('全部の変更を入れても項目は落ちません');
  let current = all;
  let parts = 2;
  while (current.length > 1) {
    const size = Math.ceil(current.length / parts);
    const chunks = Array.from({ length: Math.ceil(current.length / size) }, (_, i) => current.slice(i * size, (i + 1) * size));
    const only = chunks.find((chunk) => chunk.length < current.length && fails(chunk));
    if (only) { current = only; parts = 2; continue; }
    const drop = chunks.findIndex((_, i) => chunks.length > 2 && fails(chunks.filter((__, j) => j !== i).flat()));
    if (drop >= 0) { current = chunks.filter((_, j) => j !== drop).flat(); parts = Math.max(2, parts - 1); continue; }
    if (size === 1) break;
    parts = Math.min(current.length, parts * 2);
  }
  return current;
}

function measure(changes: Change[], end?: [number, number]) {
  const { rows } = scoreNationalPoint({}, (engine) => {
    for (const { person, stat, to } of changes) {
      const target = engine.state.persons[person];
      target.stats = { ...target.stats, [stat]: to };
    }
  }, end);
  return rows;
}
const passed = (rows: ReturnType<typeof measure>) => rows.filter((r) => r.status === '合格（発生）').map((r) => r.id);

const HELP = `npm run shake -- [--size 5] [--seeds 0:14] [--stats leadership,valor] [--until YYYY-MM] [--explain spine-01] [--out-json PATH] [--out-md PATH]
開始時の全員の能力値に −size〜+size を加え、既定で合格する背骨が何回残るかを数えます。
--explain は落ちた走行ごとに、それだけで項目が落ちる最小の変更を探します。早い項目は --until で短く切ってください。
能力の名前は ${STATS.join(', ')}。通期は1走行に十数秒かかるので、--seeds を分けて並べられます。
`;

export function parseUntil(text: string): [number, number] {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(text);
  if (!match) throw new Error(`--until は YYYY-MM です: ${text}`);
  return [Number(match[1]), Number(match[2])];
}

export function main(args: string[]): void {
  const { values } = parseArgs({ args, options: {
    size: { type: 'string', default: '5' }, seeds: { type: 'string', default: '0:14' }, stats: { type: 'string' },
    until: { type: 'string' }, explain: { type: 'string' }, 'out-json': { type: 'string' }, 'out-md': { type: 'string' },
    help: { type: 'boolean' },
  } });
  if (values.help) { process.stdout.write(HELP); return; }
  const size = Number(values.size);
  if (!Number.isInteger(size) || size < 1) throw new Error(`--size は1以上の整数です: ${values.size}`);
  const seeds = intList(values.seeds);
  if (!seeds.length) throw new Error('--seeds が空です');
  const stats = values.stats?.split(',') ?? [...STATS];
  for (const stat of stats) if (!(STATS as readonly string[]).includes(stat)) throw new Error(`能力の名前が違います: ${stat}`);
  const end = values.until === undefined ? undefined : parseUntil(values.until);

  const baseRows = measure([], end);
  const base = passed(baseRows);
  const { explain } = values;
  if (explain !== undefined && !base.includes(explain)) throw new Error(`${explain} は既定の走行で合格していません`);
  const persons = worlds().national_1560.world.persons as Persons;
  const runs = seeds.map((seed) => {
    const changes = shakeChanges(persons, size, seed, stats);
    const pass = passed(measure(changes, end));
    const cause = explain === undefined || pass.includes(explain) ? null
      : minimalCause(changes, (subset) => !passed(measure(subset, end)).includes(explain));
    return { seed, changed: changes.length, passed: pass, lost: base.filter((id) => !pass.includes(id)),
      gained: pass.filter((id) => !base.includes(id)), cause };
  });

  const label = (id: string) => `${id} ${baseRows.find((r) => r.id === id)!.label}`;
  const gained = [...new Set(runs.flatMap((r) => r.gained))].sort();
  const count = (id: string) => runs.filter((r) => r.passed.includes(id)).length;
  const lines = ['# 能力値を揺らしたときに残る合格', '',
    `national_1560 ${RULE_VERSION}、振幅0、シード0。揺れ ±${size}（${stats.join('・')}）、${runs.length}通り（${values.seeds}）`
    + `、${values.until === undefined ? '全期間' : `${values.until} まで`}。残った回数は史実の確率ではない。`, '',
    ...table(['既定で合格', '残った回数'], base.map((id) => [label(id), `${count(id)}/${runs.length}`])), '',
    `新しく合格: ${gained.map((id) => `${label(id)} ${count(id)}/${runs.length}`).join('、') || 'なし'}`, '',
    ...table(['揺れの番号', '変えた値', '合格', '失った項目'],
      runs.map((r) => [r.seed, r.changed, r.passed.length, r.lost.join(', ') || '—'])), ''];
  if (explain !== undefined) {
    lines.push(`## ${label(explain)} が落ちる最小の変更`, '',
      'この変更だけで落ち、どの1つを戻しても落ちなくなる。ほかの組でも落ちることがある。', '',
      ...table(['揺れの番号', '変更'], runs.filter((r) => r.cause).map((r) => [r.seed,
        r.cause!.map((c) => `${c.person} ${c.stat} ${c.from}→${c.to}`).join('、')])), '');
  }
  emit({ conditions: { world: 'national_1560', rule_version: RULE_VERSION, seed: 0, amplitude: 0, size, stats, seeds,
    until: values.until ?? null, explain: explain ?? null, fingerprints: nationalFingerprints() }, base, runs },
  lines.join('\n'), values['out-json'], values['out-md']);
}
