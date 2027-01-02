/** 方面軍の表示（Issue #32）。開く画面のチャンクだけが使うので、入口に入る incidentView.ts には置かない。 */
import { corpsTroopShare, type Incident, type State, type TheaterCorps } from '../engine/incident/index.ts';
import { factionLabel, monthLabel, personLabel, regionLabel } from '../engine/integration/text.ts';
import type { CorpsLog, ViewerRun } from '../state/corpsLog.ts';

export const CORPS_NOTE = '方面軍はモデルの推定で、史実の任命ではありません';

/** 受け持ちの地域。本拠を先に置き、地域が2つ以上なら本拠と分かるようにする。 */
export const corpsArea = ({ hq, regions }: TheaterCorps) => (regions.length > 1
  ? [`${regionLabel(hq)}（本拠）`, ...regions.filter((r) => r !== hq).map(regionLabel)].join('、') : regionLabel(hq));

/** 軍団長がいつから任に就いているか。世界の最初の月からの編成は、その月に任じられたという意味ではない。 */
export const corpsSince = ({ commander_since }: TheaterCorps, first: number) =>
  (commander_since <= first ? '開始時から' : `${monthLabel(commander_since)}から`);

/** 就任の時期と、家の兵に占める割合 */
export const corpsDetail = (state: State, corps: TheaterCorps, first: number) =>
  `${corpsSince(corps, first)}、家の兵の${corpsTroopShare(state, corps)}%`;

/** 並びは勢力欄と同じ（エンジンの勢力の順）。 */
export const corpsOfFaction = (state: State, fid: string) =>
  Object.values(state.theater_corps ?? {}).filter((c) => c.faction === fid);

/** ある月に、地域を受け持つ軍団長が替わったこと。before が null なら編成、after が null なら解消。 */
export interface CorpsChange { month: number; regions: string[]; before: TheaterCorps | null; after: TheaterCorps | null }

/** 同じ軍団長が一部でも受け持ち続けていれば続投とみなす。受け持ちの広さだけの変化は数えない。 */
const stays = (corps: TheaterCorps, table: Record<string, TheaterCorps>) => Object.values(table).some((c) =>
  c.faction === corps.faction && c.commander === corps.commander && c.regions.some((r) => corps.regions.includes(r)));

/** 月末どうしを比べ、地域ごとに前の軍団長と後の軍団長を組にする。最初の月からの方面軍は「開始時から」なので数えない。 */
export function corpsChanges(log: CorpsLog): CorpsChange[] {
  const out: CorpsChange[] = [];
  for (const [month, now] of log) {
    const prev = log.get(month - 1);
    if (!prev) continue;
    const ended = Object.values(prev).filter((c) => !stays(c, now));
    const begun = Object.values(now).filter((c) => !stays(c, prev));
    const pairs = new Map<string, CorpsChange>();
    for (const region of new Set([...ended, ...begun].flatMap((c) => c.regions))) {
      const before = ended.find((c) => c.regions.includes(region)) ?? null;
      const after = begun.find((c) => c.regions.includes(region)) ?? null;
      const key = `${before?.id}>${after?.id}`;
      const pair = pairs.get(key);
      if (pair) pair.regions.push(region);
      else pairs.set(key, { month, regions: [region], before, after });
    }
    out.push(...pairs.values());
  }
  return out;
}

/** 軍団長だった人物が家を離れたか、立場を変えた出来事。 */
const LEAVING = new Set(['person_died', 'defection_succeeded', 'succession', 'abdication']);

/** 同じ月に、受け持ちの支配が変わった記録か、軍団長だった人物の死去・離反などの記録があれば、その最後のもの。 */
function recordOf({ month, regions, before }: CorpsChange, chronicle: Incident[]): Incident | undefined {
  const sameMonth = chronicle.filter((i) => i.month_index === month);
  return sameMonth.filter((i) => i.state_diffs.some((d) => regions.some((r) => d.path === `regions.${r}.controller`))).at(-1)
    ?? sameMonth.filter((i) => LEAVING.has(i.kind) && !!before && Object.values(i.roles).includes(before.commander)).at(-1);
}

/** 理由は決めつけない。エンジンは交代の理由を記録しないので、だれからだれへ替わったかだけを書く。 */
function changeText({ month, regions, before, after }: CorpsChange, state: State): string {
  const named = { ...state, current_month: month };
  const who = (c: TheaterCorps) => `${personLabel(state, c.commander)}（${factionLabel(c.faction, named)}）`;
  const area = regions.map(regionLabel).join('・');
  if (before && after) return `${area}の方面軍の軍団長が替わる: ${who(before)} → ${who(after)}`;
  return after ? `${area}に方面軍ができる: 軍団長 ${who(after)}` : `${area}の方面軍がなくなる: 軍団長だった${who(before!)}`;
}

/** 年代記に足す方面軍の変化。 */
export interface CorpsChronicle {
  /** 同じ月の出来事の行に添える文。キーは incident_id */
  notes: Map<string, string[]>;
  /** 添える出来事がなく、1行にする変化。軍団長の顔ぶれが替わらないもの（編成・解消だけ）は「ログ詳細」で出す。 */
  rows: { month: number; text: string; detail: boolean }[];
}

export function corpsChronicle({ corpsLog, chronicle, state }: Pick<ViewerRun, 'corpsLog' | 'chronicle' | 'state'>): CorpsChronicle {
  const notes: CorpsChronicle['notes'] = new Map();
  const rows: CorpsChronicle['rows'] = [];
  for (const change of corpsLog ? corpsChanges(corpsLog) : []) {
    const text = changeText(change, state);
    const record = recordOf(change, chronicle);
    if (record) notes.set(record.incident_id, [...(notes.get(record.incident_id) ?? []), text]);
    else rows.push({ month: change.month, text, detail: !change.before || !change.after });
  }
  return { notes, rows };
}
