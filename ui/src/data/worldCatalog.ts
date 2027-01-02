/** 選べる世界の id と表示名。データを読み込まずに引けるように、ここを正本にする。 */
export const WORLD_LABELS = {
  okehazama_world: '桶狭間（縦切り）',
  owari_1552: '尾張掌握（1552–1560）',
  national_1560: '全国版（1560–1582）',
  national_1560_institutions: '全国版（加賀仮説あり）',
  national_1560_local_command: '全国・局地指揮仮説',
  national_1560_local_autonomy: '全国・局地自律仮説',
} as const;

export type WorldId = keyof typeof WORLD_LABELS;

export const DEFAULT_WORLD_ID: WorldId = 'national_1560_institutions';
export const worldIds = (): WorldId[] => Object.keys(WORLD_LABELS) as WorldId[];
export const isWorldId = (id: string): id is WorldId => Object.hasOwn(WORLD_LABELS, id);
export const worldLabel = (id: string): string | undefined => (isWorldId(id) ? WORLD_LABELS[id] : undefined);

/** `?world=<id>` の初期値。未知の ID は既定へ。 */
export const initialWorldId = (search: string = typeof location === 'undefined' ? '' : location.search): WorldId => {
  const id = new URLSearchParams(search).get('world');
  return id && isWorldId(id) ? id : DEFAULT_WORLD_ID;
};
