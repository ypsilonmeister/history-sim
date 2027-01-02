/** 全国版の fixture（2 か月）をビューアで操作する（L3）: 勢力の表示・再生・手入れ・世界の切り替え・画面サイズ。世界の結果は L4 node（viewer.integration.test.ts）。 */
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import '../styles/tokens.css';
import '../styles/layout.css';
import '../styles/animations.css';
import '../styles/incident.css';
import { App } from '../App';
import { cutInsFor } from '../adapter/incidentView.ts';
import { runWithNaming, toIndex } from '../engine/integration/runner.ts';
import { monthLabel } from '../engine/integration/text.ts';
import { clearSpecimens } from '../state/specimenDb.ts';
import { fixtureSource, NATIONAL_SHORT, OKEHAZAMA_SHORT } from '../test-fixtures/worlds.ts';
import { computed } from '../test-fixtures/computed.ts';

const NAT = NATIONAL_SHORT();
const FIRST = toIndex(NAT.world.period.start);
const LAST = toIndex(NAT.world.period.end);

let root: Root;
let host: HTMLElement;

const mount = (nat = NAT) => {
  host = document.body.appendChild(document.createElement('div'));
  host.id = 'root';
  root = createRoot(host);
  root.render(<App worlds={fixtureSource(nat, OKEHAZAMA_SHORT())} />);
};
// 画面幅で名札の出し方が変わるので、各テストは既定のスマホ幅から始める
beforeEach(async () => { await page.viewport(414, 896); await clearSpecimens(); });
afterEach(() => {
  root.unmount();
  host.remove();
  history.replaceState(null, '', location.pathname);
});

const button = (name: string) => page.getByRole('button', { name, exact: true });
const text = () => host.textContent ?? '';
const goTo = async (month: number) => {
  await computed();
  await page.getByRole('slider', { name: '表示月' }).fill(String(month));
};

describe('全国版の表示', () => {
  it('既定で武田・上杉・北条が地図と凡例に出て、3勢力に「（仮）」が付かない', async () => {
    mount();
    await computed();
    const legend = host.querySelector('.legend')!.textContent!;
    expect(host.querySelector('.legend summary')!.textContent).toContain('◇史料参考');
    expect(legend).toContain('武田');
    expect(legend).toContain('越後長尾');
    expect(legend).not.toContain('越後長尾（仮）');
    expect(legend).toContain('北条');
    expect(legend).not.toContain('北条（仮）');
    expect(legend).not.toContain('武田（仮）');
    const map = host.querySelector('.iv-map')!.textContent!;
    expect(map).toContain('越後（越後長尾）');
    expect(map).toContain('相模（北条）');
    expect(map).toContain('甲斐（武田）');
    for (const id of ['kai', 'echigo', 'sagami']) expect(host.querySelector(`[data-region="${id}"]`), id).not.toBeNull();
    expect(host.querySelector('.iv-map')!.textContent).not.toContain('駿河（地図外）');
    // 色が別々（代替色に落ちない）
    const fills = ['takeda', 'uesugi', 'hojo'].map((f) => (
      [...host.querySelectorAll('.legend svg')].find((s) => s.getAttribute('aria-label')?.startsWith(FACTION_NAME[f]))!
        .querySelector('circle')!.getAttribute('fill')));
    expect(new Set(fills).size).toBe(3);
  });

  it('初期表示と標準ズームへの復帰で多気館・田城城が表示範囲に収まる', async () => {
    mount();
    await computed();
    const map = host.querySelector<SVGSVGElement>('svg.map')!;
    const assertCastlesInView = () => {
      const { width, height } = map.viewBox.baseVal;
      const toScreen = map.getScreenCTM()!;
      const topLeft = new DOMPoint(0, 0).matrixTransform(toScreen);
      const bottomRight = new DOMPoint(width, height).matrixTransform(toScreen);
      for (const id of ['ise_south', 'shima_tashiro']) {
        const castle = map.querySelector<SVGGElement>(`[data-region="${id}"]`)!;
        const bounds = castle.getBoundingClientRect();
        expect(bounds.width, id).toBeGreaterThan(0);
        expect(bounds.left, id).toBeGreaterThanOrEqual(topLeft.x);
        expect(bounds.right, id).toBeLessThanOrEqual(bottomRight.x);
        expect(bounds.top, id).toBeGreaterThanOrEqual(topLeft.y);
        expect(bounds.bottom, id).toBeLessThanOrEqual(bottomRight.y);
      }
    };
    assertCastlesInView();
    await button('近接').click();
    const camera = map.querySelector('.camera')!;
    const cameraReset = () => new DOMMatrix(getComputedStyle(camera).transform).isIdentity;
    await expect.poll(cameraReset).toBe(false);
    await button('標準').click();
    await expect.poll(cameraReset).toBe(true);
    assertCastlesInView();
  });

  it('畿内の城名と支配チップを表示し、両方の拠点を選択できる', async () => {
    mount();
    await computed();
    const map = host.querySelector<SVGSVGElement>('svg.map')!;
    for (const [id, name, region] of [
      ['settsu_akutagawa', '芥川山城', '芥川周辺'],
      ['yamato_shigisan', '信貴山城', '信貴山周辺'],
    ]) {
      const castle = map.querySelector<SVGGElement>(`[data-region="${id}"]`)!;
      expect(castle.textContent).toContain(name);
      expect(castle.textContent).toContain(`${region}（三好）`);
      expect(castle.querySelector('.site-leader')).not.toBeNull();
      const chip = castle.querySelector('.chip')!.getBoundingClientRect();
      expect(chip.left).toBeGreaterThan(map.getScreenCTM()!.e);
      await button(`${region}の詳細`).click();
      expect(castle.querySelector('.select-ring')).not.toBeNull();
    }
    // 名札は隣の拠点に重なりうるので、どの名札もクリックを受けない
    for (const chip of map.querySelectorAll('.castle .chip rect')) {
      expect(getComputedStyle(chip).pointerEvents).toBe('none');
    }
    const fills = map.querySelectorAll<SVGPathElement>('path[data-territory][fill="#704a31"]');
    // 既存7地域に岸和田の局地点だけを追加。和泉の親面は三好領とみなさない。
    expect([...fills].map(fill => fill.getAttribute('data-territory')).sort()).toEqual([
      'awa', 'awa_shozui', 'awaji', 'izumi_kishiwada', 'sanuki_sogo', 'settsu_akutagawa', 'yamashiro', 'yamato_shigisan',
    ].sort());
    const land = map.querySelector<SVGPathElement>('clipPath path')!;
    for (const fill of fills) {
      const { x, y, width, height } = fill.getBBox();
      const center = new DOMPoint(x + width / 2, y + height / 2);
      expect(fill.isPointInFill(center) && land.isPointInFill(center)).toBe(true);
      expect(fill.closest('g[clip-path]') !== null).toBe(!fill.hasAttribute('data-local-site'));
    }
    const owner = map.querySelector<SVGGElement>('[aria-label="三好長慶を見る"]')!.getBoundingClientRect();
    for (const label of map.querySelectorAll('.castle-name')) {
      const bounds = label.getBoundingClientRect();
      expect(bounds.left > owner.right || bounds.right < owner.left
        || bounds.top > owner.bottom || bounds.bottom < owner.top).toBe(true);
    }
  });

  it('広い画面の全国シートに四国10拠点と8勢力（「（仮）」なし）を表示し、中部シートには出ない（Issue #92 V9 / #430）', async () => {
    await page.viewport(1366, 900);
    mount();
    await computed();
    const map = host.querySelector<SVGSVGElement>('svg.map')!;
    const shikokuExpected: [string, string][] = [
      ['tosa_okou', '岡豊周辺（長宗我部）'],
      ['tosa_motoyama', '本山周辺（本山）'],
      ['tosa_aki', '安芸城周辺（安芸）'],
      ['tosa_nakamura', '中村周辺（土佐一条）'],
      ['iyo_yuzuki', '湯築周辺（河野）'],
      ['iyo_kurose', '黒瀬周辺（西園寺）'],
      ['iyo_jizogatake', '地蔵嶽周辺（伊予宇都宮）'],
      ['sanuki_amagiri', '天霧周辺（香川）'],
      ['sanuki_sogo', '十河周辺（三好）'],
      ['awa_shozui', '勝瑞周辺（三好）'],
    ];
    for (const [id, label] of shikokuExpected) {
      const node = map.querySelector<SVGGElement>(`[data-region="${id}"]`);
      expect(node, id).not.toBeNull();
      expect(node!.textContent, id).toContain(label);
    }
    // 中部シートに切り替えると四国の10拠点は出ない
    await button('中部').click();
    await expect.element(button('中部')).toHaveAttribute('aria-pressed', 'true');
    const chubuMap = host.querySelector<SVGSVGElement>('svg.map')!;
    for (const [id] of shikokuExpected) {
      expect(chubuMap.querySelector(`[data-region="${id}"]`), id).toBeNull();
    }
  });

  it('局地拠点を全国シートだけに表示し、通常勢力の日本語ラベルを使う', async () => {
    await page.viewport(1366, 900);
    mount();
    await computed();
    const map=host.querySelector<SVGSVGElement>('svg.map')!;
    const expected: [string,string][] = [
      ['satsuma_uchijo', '鹿児島内城周辺（島津）'],
      ['oosumi_kouyama', '高山城周辺（肝付）'],
      ['hyuga_obi', '飫肥周辺（豊州島津）'],
      ['hyuga_miyakonojo', '都城周辺（北郷）'],
      ['bungo_funai', '府内周辺（大友）'],
      ['chikuzen_gakuzan', '岳山城周辺（宗像）'],
      ['hizen_saga', '佐嘉周辺（龍造寺）'],
      ['hizen_omura', '大村周辺（大村）'],
      ['hizen_hirado', '平戸周辺（松浦）'],
      ['higo_hitoyoshi', '人吉周辺（相良）'],
      ['dewa_yonezawa', '米沢城周辺（伊達）'],
      ['dewa_yamagata', '山形城周辺（最上）'],
      ['mutsu_kurokawa', '黒川城周辺（蘆名）'],
      ['mutsu_miharu', '三春城周辺（田村）'],
      ['mutsu_odaka', '小高城周辺（相馬）'],
      ['mutsu_sannohe', '三戸城周辺（南部）'],
      ['dewa_hiyama', '檜山城周辺（檜山安東）'],
      ['dewa_numadate', '沼館城周辺（小野寺）'],
      ['hida_hagiwara', '萩原周辺（三木（姉小路））'],
      ['buzen_myokendake', '妙見岳城周辺（大友）'],
      ['chikugo_takao', '鷹尾城周辺（田尻）'],
      ['tamba_kuroi', '黒井城周辺（赤井（黒井））'],
      ['harima_tatsuno', '龍野古城周辺（龍野赤松）'],
      ['bizen_tenjinyama', '天神山城周辺（浦上（宗景））'],
      ['bitchu_tsurukubi', '成羽鶴首城周辺（三村）'],
      ['hoki_kawaoka', '河岡周辺（尼子）'],
      ['izumi_kishiwada', '岸和田城周辺（三好）'],
      ['kii_kameyama', '亀山城周辺（日高湯河）'],
      ['tajima_konosumiyama', '此隅山城周辺（但馬山名）'],
      ['mimasaka_takada', '高田城周辺（美作三浦）'],
      ['tsushima_kaneishi', '金石屋形（対馬宗）'],
      ['ise_north_kanbe', '神戸城周辺（神戸）'],
      ['sado_hamochi', '羽茂城周辺（羽茂本間）'],
      ['tango_fuchu', '丹後府中（丹後一色）'],
      ['bingo_kannabe', '神辺城周辺（毛利）'],
      ['iwami_yamabuki', '山吹城周辺（尼子）'],
      ['inaba_fuse_tenjin', '布施天神山城周辺（因幡山名）'],
      ['iki_tateishi', '立石周辺（立石（壱岐））'],
      ['iga_momochi', '百地砦周辺（喰代百地）'],
      ['oki_kounoo', '国府尾城周辺（隠岐（国府尾））'],
    ];
    for(const [id,label] of expected){
      const node=map.querySelector(`[data-region="${id}"]`);
      expect(node,id).not.toBeNull();
      expect(node!.textContent,id).toContain(label);
      expect(map.querySelector(`[data-territory="${id}"]`),id).not.toBeNull();
    }
    await button('府内周辺の詳細').click();
    expect(map.querySelector('[data-region="bungo_funai"] .select-ring')).not.toBeNull();
    await button('中部').click();
    await expect.element(button('中部')).toHaveAttribute('aria-pressed','true');
    for(const [id] of expected) expect(host.querySelector(`svg.map [data-region="${id}"]`),id).toBeNull();
  });

  it('スマホ幅では、拡大するまで領地1つの仮勢力の名札を隠す（docs/decisions/2026-12-26_compact-map-labels.md）', async () => {
    await page.viewport(414, 896);
    // 全国版から仮勢力が全廃されたため、合成 stub でスマホ幅の省略表示を検証する
    const stubbedNat = {
      ...NAT,
      world: {
        ...NAT.world,
        factions: {
          ...NAT.world.factions,
          motoyama: { ...NAT.world.factions.motoyama, stub: { replace_with: '本山', schedule: [] } },
        },
      },
    };
    mount(stubbedNat);
    await computed();
    const map = host.querySelector<SVGSVGElement>('svg.map')!;
    const region = (id: string) => map.querySelector(`[data-region="${id}"]`)!.textContent;
    // 拠点は残り、名札と当主の札だけを出さない
    expect(region('tosa_motoyama')).not.toContain('本山周辺（本山（仮））');
    expect(map.querySelector('[aria-label="本山茂辰を見る"]')).toBeNull();
    expect(region('awa_shozui')).toContain('勝瑞周辺（三好）');
    await button('近接').click();
    await expect.poll(() => region('tosa_motoyama')).toContain('本山周辺（本山（仮））');
    expect(map.querySelector('[aria-label="本山茂辰を見る"]')).not.toBeNull();
    await button('標準').click();
    await expect.poll(() => region('tosa_motoyama')).not.toContain('本山周辺（本山（仮））');
  });

  it('支配者のいない地域の境界も描き、「勢力」の表示を切ると消える。破線はなく、中部シートには境界線の層がない（Issue #134）', async () => {
    mount();
    await computed();
    const map = () => host.querySelector<SVGSVGElement>('svg.map')!;
    // 国の面と境界線は後から届く。届いてから、面が無いことを確かめる
    await expect.poll(() => map().querySelector('[data-border="etchu~noto"]')).not.toBeNull();
    // 越中と能登はどちらも支配者がいない
    for (const id of ['etchu', 'noto']) expect(map().querySelector(`[data-territory="${id}"]`), id).toBeNull();
    for (const path of map().querySelectorAll('[data-border]')) expect(getComputedStyle(path).strokeDasharray).toBe('none');
    const legend = host.querySelector('.legend')!;
    expect(legend.textContent).toContain('境界は1920年の郡界を束ねて推定した国境');
    expect(legend.textContent).toContain('勢力色の丸は局地拠点（大きさは領地の広さを表さない）');
    expect(legend.textContent).not.toContain('暫定表示');
    expect(legend.querySelector('a[href="https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2015.html"]')!.textContent)
      .toContain('国土数値情報');
    expect(legend.querySelector('a[href="https://nlftp.mlit.go.jp/ksj/other/agreement_02.html"]')).not.toBeNull();
    await page.getByText('表示', { exact: true }).click();
    await page.getByRole('checkbox', { name: '勢力圏' }).click();
    await expect.poll(() => map().querySelectorAll('[data-border]').length).toBe(0);
    await page.getByRole('checkbox', { name: '勢力圏' }).click();
    await expect.poll(() => map().querySelectorAll('[data-border]').length).toBeGreaterThan(0);
    await button('中部').click();
    await expect.poll(() => map().querySelectorAll('[data-border]').length).toBe(0);
  });

  it('「再生」で最初の月から自動で進み、カットインが自動で閉じて続き、最後の月に結末が出る（英語 ID が出ない）', async () => {
    mount();
    await computed();
    const date = () => host.querySelector('.iv-date')!.textContent ?? '';
    // 前提: 最初の月にカットインがある（無ければ「自動で閉じて続く」の検査にならない）
    const run = runWithNaming(NAT.world, { worldSeed: 0, amplitude: 0, interventions: [], registry: NAT.registry });
    expect(cutInsFor(run, FIRST).length).toBeGreaterThan(0);
    expect(date()).toContain('開始前');
    await userEvent.selectOptions(page.getByRole('combobox', { name: '再生速度' }), '速い');
    await button('再生').click();
    await expect.poll(date, { timeout: 15_000, interval: 50 }).toBe(monthLabel(FIRST));
    // カットインで止まり、時間が経つと自動で閉じて先へ進む
    await expect.poll(() => host.querySelector('.iv-cutin'), { timeout: 10_000, interval: 50 }).not.toBeNull();
    await expect.poll(() => host.querySelector('.iv-cutin'), { timeout: 10_000, interval: 50 }).toBeNull();
    expect(text()).not.toContain('この世界の結末');
    // 最後まで飛ばさずに、期間末で結末が開く
    await expect.poll(text, { timeout: 15_000, interval: 100 }).toContain('この世界の結末');
    expect(date()).toBe(monthLabel(LAST));
    expect(text()).not.toMatch(/uesugi_|hojo|takeda_|fac_ind_|\[object|undefined/);
  });

  it('能力値の手入れで差分が出る', async () => {
    mount();
    await button('手入れ').click();
    await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), 'takeda-harunobu');
    await page.getByLabelText(/^値/).fill('0');
    await button('この手入れを投入').click();
    await expect.poll(text).toContain('→ 0');
    expect(text()).toContain('手入れ 1 件');
  });

  it('世界を切り替えると選択・パネル・手入れがリセットされ、地図も桶狭間に変わる', async () => {
    mount();
    await computed();
    host.querySelector<SVGRectElement>('[data-region="echigo"] .hit')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await expect.poll(text).toContain('越後');
    await goTo(FIRST);
    await button('設定').click();
    await userEvent.selectOptions(page.getByRole('combobox', { name: '世界', exact: true }), 'okehazama_world');
    await button('再実行').click();
    await expect.poll(() => host.querySelector('[data-region="kai"]')).toBeNull();
    expect(host.querySelector('[data-region="owari"]')).not.toBeNull();
    expect(host.querySelector('.iv-date')!.textContent).toContain('開始前');
    expect(host.querySelector('.legend')!.textContent).not.toContain('武田');
    expect(text()).toContain('桶狭間（縦切り）に切り替えました');
  });

  it('標本は世界を覚え、別世界の標本を復元すると世界ごと切り替わる', async () => {
    mount();
    await button('最後まで').click();
    await button('標本を保存').click();
    await expect.poll(text).toContain('保存しました');
    await button('閉じる').click();
    await button('設定').click();
    await userEvent.selectOptions(page.getByRole('combobox', { name: '世界', exact: true }), 'okehazama_world');
    await button('再実行').click();
    await expect.poll(() => host.querySelector('[data-region="kai"]')).toBeNull();
    await button('標本箱（1）').click();
    expect(text()).not.toMatch(/uesugi|hojo/);
    await button('この条件で再実行').click();
    await expect.poll(() => host.querySelector('[data-region="kai"]')).not.toBeNull();
    expect(text()).toContain('の条件で再実行しました');
  });
});

const FACTION_NAME: Record<string, string> = { takeda: '武田', uesugi: '越後長尾', hojo: '北条' };
const SIZES = [[1366, 768], [1100, 700], [769, 600], [390, 844], [844, 390]] as const;

describe('全国版（人物 37 名）の画面サイズ', () => {
  it.each(SIZES)('%i×%i で人物タブと手入れダイアログが横にはみ出さない', async (width, height) => {
    await page.viewport(width, height);
    mount();
    await computed();
    const overflow = () => document.documentElement.scrollWidth - document.documentElement.clientWidth;
    expect(overflow()).toBeLessThanOrEqual(1);
    await page.getByRole('tab', { name: '人物' }).click().catch(() => button('人物').click());
    expect(host.querySelectorAll('.roster li, .roster button').length).toBeGreaterThan(0);
    expect(overflow()).toBeLessThanOrEqual(1);
    await button('手入れ').click();
    const select = page.getByRole('combobox', { name: '人物', exact: true });
    await expect.element(select).toBeInTheDocument();
    const box = (document.querySelector('dialog, [role="dialog"]') ?? host).getBoundingClientRect();
    expect(box.right).toBeLessThanOrEqual(window.innerWidth + 1);
    expect(overflow()).toBeLessThanOrEqual(1);
  });
});
