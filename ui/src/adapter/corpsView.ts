/** 方面軍の表示（Issue #32）。開く画面のチャンクだけが使うので、入口に入る incidentView.ts には置かない。 */
import { corpsTroopShare, type State, type TheaterCorps } from '../engine/incident/index.ts';
import { monthLabel, regionLabel } from '../engine/integration/text.ts';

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
