import { LAND, RIVERS, makeProjector, makeSite, type GeoSet } from './geography.ts';
import projection from '@data/national/map_projection.json';

const base = projection.okehazama;
const project = makeProjector(35.49, 136.59, 1200, 1440);
const site = makeSite(project);
const zoom = (path: string) =>
  path.replace(/([\d.]+) ([\d.]+)/g, (_, x, y) =>
    project(base.north - Number(y) / base.latUnit, base.west + Number(x) / base.lonUnit)
      .map((v) => v.toFixed(1))
      .join(' '),
  );
const sites = [
  site('mino', '美濃', 35.434, 136.782, 'area', 'mino'),
  site('inuyama', '犬山城', 35.388, 136.939, 'honjo', 'inuyama'),
  site('iwakura', '岩倉城', 35.278, 136.876, 'honjo', 'iwakura'),
  site('shobata', '勝幡城', 35.205, 136.748, 'honjo', 'shobata'),
  site('kiyosu', '清洲城', 35.217, 136.844, 'honjo', 'kiyosu', 'top'),
  site('nagoya', '那古野城', 35.185, 136.899, 'honjo', 'nagoya'),
  site('suemori', '末森城', 35.166, 136.962, 'honjo', 'suemori', 'right'),
  site('narumi', '鳴海城', 35.08, 136.949, 'honjo', 'narumi'),
  site('ogawa', '緒川城', 34.98, 136.97, 'honjo', 'ogawa', 'left'),
  site('mikawa', '三河', 34.956, 137.159, 'area', 'mikawa'),
];
export const OWARI_GEO: GeoSet = {
  id: 'owari_1552',
  width: 1000,
  viewportHeight: 720,
  sites: Object.fromEntries(sites.map((s) => [s.id, s])),
  anchors: {
    oda: { at: [425, 390], region: 'nagoya' },
    oda_yamato: { at: [345, 305], region: 'kiyosu' },
    oda_ise: { at: [400, 230], region: 'iwakura' },
    shiba: { at: [305, 350], region: 'kiyosu' },
    mizuno: { at: [500, 610], region: 'ogawa' },
    imagawa: { at: [800, 540], region: 'mikawa' },
    saito: { at: [270, 80], region: 'mino' },
  },
  land: zoom(LAND),
  rivers: RIVERS.map((r) => ({ ...r, d: zoom(r.d) })),
  shapes: {
    mino: 'M0 0H660L430 140L300 180L170 255H0Z',
    inuyama: 'M430 140L660 0L690 200L510 210Z',
    iwakura: 'M300 180L430 140L510 210L472 310L395 278L300 285Z',
    kiyosu: 'M300 285L395 278L415 338L332 390L290 360Z',
    shobata: 'M170 255L300 180L300 285L290 360L332 390L220 480L150 415Z',
    nagoya: 'M332 390L415 338L478 378L465 457L408 490L220 480Z',
    suemori: 'M395 278L472 310L510 210L690 200L650 435L465 457L478 378L415 338Z',
    narumi: 'M408 490L465 457L650 435L590 555L486 560Z',
    ogawa: 'M486 560L590 555L555 674L420 708L380 576Z',
    mikawa: 'M690 200H1000V720H555L590 555L650 435Z',
  },
  mountains: [],
  roads: [],
  provinces: [],
  plains: [],
  places: [],
  edgeNotes: [],
  offmapBox: null,
  lowLabels: [],
  note: '城を核とする尾張八圏の概略図。美濃と三河は境界地域。城の位置・境界は模式的に表示。',
};
