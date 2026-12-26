/** Issue #127: 全国の仮置き（令制国1つ＝地域1つ）が足した地域・勢力。各サイドカーの regions が正本。 */
import tanba from '@data/national/sources/stubs_tanba.json';
import chugoku from '@data/national/sources/stubs_chugoku.json';
import shikoku from '@data/national/sources/stubs_shikoku.json';
import kyushu from '@data/national/sources/stubs_kyushu.json';
import ou from '@data/national/sources/stubs_ou.json';
import hokuriku from '@data/national/sources/stubs_hokuriku.json';
import kanto from '@data/national/sources/stubs_kanto.json';

export const STUB_SIDECARS = { tanba, chugoku, shikoku, kyushu, ou, hokuriku, kanto } as Record<string, any>;
export const STUB_REGIONS: string[] = Object.values(STUB_SIDECARS).flatMap((s) => Object.keys(s.regions));
export const STUB_FACTIONS: string[] = [];

/**
 * 仮置きが既存地域の neighbors に足した辺（既存側）。ここに無い既存×新規の辺は、各サイドカーの excluded_edges に
 * 計測つきで記録してある（既存18地域の振幅0を変えるため、または局地拠点の形を守るために外した）。
 */
export const STUB_NEIGHBORS: Record<string, string[]> = {
  awa: ['iyo', 'sanuki', 'tosa', 'awaji'],
  bungo: ['chikugo', 'chikuzen', 'higo', 'hyuga'],
  buzen: ['chikuzen'],
  izumo: ['hoki'],
  bingo: ['bitchu', 'hoki'],
  mino: ['hida'],
  shinano_north: ['etchu'],
  echigo: ['dewa', 'etchu', 'mutsu'],
  kozuke_west: ['musashi'],
  kozuke_north: ['mutsu', 'shimotsuke'],
  kozuke_east: ['musashi', 'shimotsuke'],
  sagami: ['musashi'],
  wakasa: ['tamba'],
  settsu_akutagawa: ['awaji'],
};

/** Issue #102: 国の接し方の表には無い、新しい地域どうしの海路。 */
export const STUB_SEA_EDGES: string[] = [];
