/** 地図の部品テスト（L3）。状態は fixture（世界の初期状態に手を加えたもの）を props で渡し、世界は走らせない。 */
import { page } from 'vitest/browser';
import { IncidentViewer } from './IncidentViewer';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../styles/tokens.css';
import '../styles/layout.css';
import '../styles/animations.css';
import '../styles/incident.css';
import type { Incident, State } from '../engine/incident/index.ts';
import projections from '../../../data/national/map_projection.json';
import coordinates from '../../../data/national/map_sites.json';
import { OKEHAZAMA_GEO, sitePoint } from '../data/geography';
import { CHUBU_GEO } from '../data/geography.chubu.ts';
import { NATIONAL_GEO } from '../data/geography.regions.ts';
import { INITIAL_STATE as WORLD } from '../test-fixtures/uiState.ts';
import { fixtureSource, NATIONAL_SHORT, OKEHAZAMA_SHORT } from '../test-fixtures/worlds.ts';
import { computed } from '../test-fixtures/computed.ts';
import { ALL_LAYERS, IncidentMap, fullView } from './StrategicMap';
import { FACTIONS } from '../data/metadata';

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  root.unmount();
  host.remove();
});

describe('レイアウト', () => {
  it('全種類の関係線が描かれる', async () => {
    const kinds = ['war', 'alliance', 'subordinate', 'truce', 'hostile'];
    const state = { ...WORLD, relations: kinds.map((kind) => ({ between: ['oda', 'saito'], kind })) } as State;
    const ghost = { ...WORLD, relations: [{ between: ['oda', 'imagawa'], kind: 'alliance' }] } as State;
    root.render(<IncidentMap state={state} ghost={ghost} monthEvents={[]} changedRegions={[]} />);
    await expect.poll(() => host.querySelectorAll('.relation')).toHaveLength(6);
    for (const kind of [...kinds, 'lost']) {
      const path = host.querySelector(`.relation.${kind} path:not(.relation-hit)`)!;
      expect(getComputedStyle(path).stroke, kind).not.toBe('none');
    }
  });
});

describe('制度拠点の史料参考', () => {
  it('全国の二地点に支配とは別の菱形を表示し、地域操作・勢力色・差分に混ぜない', async () => {
    const state = structuredClone(NATIONAL_SHORT().world);
    const base = fullView(NATIONAL_GEO);
    const source = structuredClone(state);
    const render = (k: number, layers=ALL_LAYERS, diffOnly=false) => root.render(<IncidentMap
      state={state} geo={NATIONAL_GEO} monthEvents={[]} changedRegions={[]}
      view={{...base,k}} layers={layers} diffOnly={diffOnly} compact />);
    render(1);
    await expect.poll(()=>host.querySelectorAll('[data-institution-ref]')).toHaveLength(2);
    for (const ref of NATIONAL_GEO.institutionRefs!) {
      const node=host.querySelector<SVGGElement>(`[data-institution-ref="${ref.id}"]`)!;
      expect(node.getAttribute('role')).toBe('img');
      expect(node.getAttribute('aria-label')).toContain('1560-05史料参考');
      expect(node.getAttribute('aria-label')).toContain('領有・兵力・現在の存続を表さない');
      expect(node.querySelector('text')?.textContent).toBe(ref.name);
      expect(node.querySelector('path')?.getAttribute('d')).toBe('M0-7L7 0L0 7L-7 0Z');
      expect(host.querySelector(`[data-region="${ref.id}"]`)).toBeNull();
      expect(host.querySelector(`[data-territory="${ref.id}"]`)).toBeNull();
      expect(node.querySelector('[role="button"]')).toBeNull();
    }
    expect(host.querySelector('[data-territory="kaga"]')).toBeNull();
    expect(state).toEqual(source);
    render(1,{...ALL_LAYERS,castles:false});
    await expect.poll(()=>host.querySelectorAll('[data-institution-ref]')).toHaveLength(0);
    render(2,ALL_LAYERS,true);
    await expect.poll(()=>host.querySelectorAll('[data-institution-ref]')).toHaveLength(2);
    for(const ref of NATIONAL_GEO.institutionRefs!){
      const mark=host.querySelector<SVGPathElement>(`[data-institution-ref="${ref.id}"] path`)!;
      const bounds=mark.getBoundingClientRect();
      expect(bounds.width).toBeGreaterThanOrEqual(11);
      expect(bounds.width).toBeLessThanOrEqual(18);
    }
    root.render(<IncidentMap state={WORLD} geo={OKEHAZAMA_GEO} monthEvents={[]} changedRegions={[]} />);
    await expect.poll(()=>host.querySelectorAll('[data-institution-ref]')).toHaveLength(0);
  });

  it.each([
    ['スマホ', 390, 844, 600, true, 3],
    ['パソコン', 1366, 900, 720, false, 0.5],
  ] as const)('%sの幅で、名札は地域の名札と同じ大きさで印のそばに置く', async (_, width, screen, height, compact, near) => {
    await page.viewport(width, screen);
    host.style.cssText = `width: ${compact ? width : 900}px; height: ${height}px`;
    const state = NATIONAL_SHORT().world;
    for (const k of [1, 1.85]) {
      root.render(<IncidentMap state={state} geo={NATIONAL_GEO} monthEvents={[]} changedRegions={[]}
        view={{ ...fullView(NATIONAL_GEO), k }} compact={compact} />);
      await expect.poll(() => host.querySelector<SVGGElement>('.camera')?.style.transform).toContain(`scale(${k})`);
      // 名札の高さを単位にして、印の縁から名札の縁までの離れを測る（地図の縮尺に依らない）。
      const measure = (id: string) => {
        const ref = host.querySelector(`[data-institution-ref="${id}"]`)!;
        const label = ref.querySelector('rect')!.getBoundingClientRect();
        const mark = ref.querySelector('path')!.getBoundingClientRect();
        const region = host.querySelector('[data-region] .chip rect')!.getBoundingClientRect();
        const dx = Math.max(0, label.left - mark.right, mark.left - label.right);
        const dy = Math.max(0, label.top - mark.bottom, mark.top - label.bottom);
        return { size: label.height / region.height, gap: Math.hypot(dx, dy) / label.height };
      };
      for (const { id, name } of NATIONAL_GEO.institutionRefs!) {
        await expect.poll(() => measure(id).size, { message: `${name} k=${k}` }).toBeCloseTo(1, 1);
        await expect.poll(() => measure(id).gap, { message: `${name} k=${k}` }).toBeLessThan(near);
      }
    }
  });
});

describe('発生型ビューア', () => {
  it('同じ向きの作戦が複数あってもチップが重ならない', async () => {
    const campaign = { attacker: 'imagawa', origin: 'mikawa', target: 'owari', phase: 'marching', troops_active: 1, supply_line_ok: true };
    const state = { ...WORLD, campaigns: { a: campaign, b: campaign, c: campaign } } as unknown as State;
    root.render(<IncidentMap state={state} monthEvents={[]} changedRegions={[]} />);
    await expect.poll(() => host.querySelectorAll('.campaign .chip rect')).toHaveLength(3);
    const boxes = [...host.querySelectorAll('.campaign .chip rect')].map((r) => r.getBoundingClientRect())
      .sort((a, b) => a.top - b.top);
    boxes.slice(1).forEach((box, i) => expect(box.top).toBeGreaterThanOrEqual(boxes[i].bottom));
  });

  const launched = (id: string, campaign: string): Incident => ({
    incident_id: id, kind: 'invasion_launched', month_index: 0, campaign_id: campaign, region_id: null, roles: {},
    causal_links: [], pre_state_ref: {}, outcome: { troops: 100 }, state_diffs: [], rng_traces: [],
  });
  const arrowTitles = () => [...host.querySelectorAll('.campaign title')].map((t) => t.textContent ?? '');
  const camp = (attacker: string, origin: string, target: string, phase: string) => ({
    attacker, origin, target, phase, commander: '', troops_active: 100, supply_carried: 0, supply_line_ok: true,
    contested: false, objective_outcome: null, launch_month: 0,
  });

  it('出陣と同じ月に占領へ移った作戦は、占領中の矢印1本だけになる', async () => {
    const state = { ...WORLD, campaigns: { c1: camp('saito', 'mino', 'owari', 'occupying') } } as unknown as State;
    root.render(<IncidentMap state={state} monthEvents={[launched('i1', 'c1')]} changedRegions={[]} />);
    await expect.poll(() => arrowTitles().length).toBeGreaterThan(0);
    // 月末状態に占領中の作戦があるので、同じ月の出陣の記録から矢印を足さない
    expect(arrowTitles()).toHaveLength(1);
    expect(arrowTitles()[0]).toContain('占領中');
  });

  it('進行中の作戦を矢印で描く', async () => {
    // 出陣から撤退までが同じ月で終わる作戦は月末状態に現れず、年代記の出陣と撤退から 2 本描かれる
    const retreat = { ...launched('i2', 'c2'), kind: 'retreat', pre_state_ref: { attacker_troops: 80 } };
    const state = { ...WORLD, campaigns: { c2: camp('imagawa', 'mikawa', 'owari', 'retreated') } } as unknown as State;
    root.render(<IncidentMap state={state} monthEvents={[launched('i1', 'c2'), retreat]} changedRegions={[]} />);
    await expect.poll(() => host.querySelectorAll('.campaign .march').length).toBe(2);
    expect(host.textContent).toContain('今川 当月出陣');
    expect(host.textContent).toContain('今川 当月撤退');
  });

  it('全国版の城印と往復の矢印は実座標に置き、浸透チップは表示位置に置く', async () => {
    const def = NATIONAL_SHORT();
    const campaign = camp('saito', 'mino', 'owari', 'retreated');
    const retreat = { ...launched('i2', 'c1'), kind: 'retreat', pre_state_ref: { attacker_troops: 80 } };
    const state = {
      ...def.world,
      campaigns: { c1: campaign },
      infiltrations: { i1: { actor: 'saito', target_region: 'owari', phase: 'active', progress: 15 } },
    } as unknown as State;
    root.render(<IncidentMap state={state} geo={NATIONAL_GEO} monthEvents={[launched('i1', 'c1'), retreat]} changedRegions={[]} />);
    await expect.poll(() => host.querySelectorAll('.campaign .march')).toHaveLength(2);

    const project = ([lat, lon]: number[]) => ({
      x: (lon - projections.national.west) * projections.national.lonUnit,
      y: (projections.national.north - lat) * projections.national.latUnit,
    });
    const owari = project(coordinates.owari);
    const mino = project(coordinates.mino);
    const [outbound, returning] = host.querySelectorAll<SVGPathElement>('.campaign .march');
    const expectPoint = (actual: DOMPoint, expected: { x: number; y: number }) => {
      expect(actual.x).toBeCloseTo(expected.x, 1);
      expect(actual.y).toBeCloseTo(expected.y, 1);
    };
    expectPoint(outbound.getPointAtLength(0), mino);
    expectPoint(outbound.getPointAtLength(outbound.getTotalLength()), owari);
    expectPoint(returning.getPointAtLength(0), owari);
    expectPoint(returning.getPointAtLength(returning.getTotalLength()), mino);

    const castle = host.querySelector<SVGGraphicsElement>('[data-region="owari"] .keep')!;
    const camera = host.querySelector<SVGGElement>('.camera')!;
    expectPoint(new DOMPoint().matrixTransform(camera.getCTM()!.inverse().multiply(castle.getCTM()!)), owari);
    const [x, y] = NATIONAL_GEO.sites.owari.display;
    expect(host.querySelector('.infiltration')?.getAttribute('transform')).toBe(`translate(${x} ${y + 84})`);
  });

  it('局地拠点の印は、国の面が後から支配されても面より後に描く（Issue #134）', async () => {
    const state = structuredClone(NATIONAL_SHORT().world);
    state.regions.tosa.controller = 'mori';
    root.render(<IncidentMap state={state} geo={NATIONAL_GEO} monthEvents={[]} changedRegions={[]} />);
    await expect.poll(() => host.querySelector('[data-territory="tosa_okou"]')).not.toBeNull();
    const face = host.querySelector('[data-territory="tosa"]')!;
    const mark = host.querySelector('[data-territory="tosa_okou"]')!;
    expect(face.compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('全国の局地点は国の面と区別し、実座標・勢力色・比較・レイヤーに追従する（#428）', async () => {
    await page.viewport(1366, 900);
    host.style.cssText = 'width: 900px; height: 720px';
    const state = structuredClone(NATIONAL_SHORT().world);
    const id = 'hoki_kawaoka';
    const point = NATIONAL_GEO.sites[id].marker!;
    const mark = () => host.querySelector<SVGPathElement>(`[data-territory="${id}"][data-local-site]`);
    const parent = () => host.querySelector('[data-territory="hoki"]');
    const render = (world: State, ghost = world, layers = ALL_LAYERS, diffOnly = false) => root.render(
      <IncidentMap state={world} geo={NATIONAL_GEO} ghost={ghost} layers={layers} diffOnly={diffOnly} monthEvents={[]} changedRegions={[]} />);
    render(state);
    await expect.poll(() => mark()).not.toBeNull();
    expect(host.querySelectorAll('[data-local-site]')).toHaveLength(54);
    expect(parent()).toBeNull();
    const bbox = mark()!.getBBox();
    expect(bbox.x + bbox.width / 2).toBeCloseTo(point[0], 1);
    expect(bbox.y + bbox.height / 2).toBeCloseTo(point[1], 1);
    expect(mark()!.getAttribute('fill')).toBe(FACTIONS.amago.main);
    expect(mark()!.getAttribute('fill-opacity')).toBe('1');
    expect(mark()!.closest('g[clip-path]')).toBeNull();
    expect(host.querySelector('[data-territory="iki_tateishi"]')?.closest('g[clip-path]')).toBeNull();
    expect(host.querySelector('[data-territory="izumo"]')?.hasAttribute('data-local-site')).toBe(false);

    const changed = structuredClone(state);
    changed.regions[id].controller = 'mori';
    changed.regions.hoki.controller = 'amago';
    render(changed, state, ALL_LAYERS, true);
    await expect.poll(() => mark()?.getAttribute('fill')).toBe(FACTIONS.mori.main);
    expect(parent()?.getAttribute('fill-opacity')).toBe('0.5');
    expect(mark()!.getAttribute('opacity')).toBe('1');
    expect([...host.querySelectorAll('.ghost-area')].some(path => path.getAttribute('d') === mark()!.getAttribute('d'))).toBe(true);
    expect(parent()!.compareDocumentPosition(mark()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const unheld = structuredClone(state);
    unheld.regions[id].controller = null;
    render(unheld);
    await expect.poll(mark).toBeNull();
    render(state, state, { ...ALL_LAYERS, territory: false });
    await expect.poll(() => host.querySelectorAll('[data-local-site]')).toHaveLength(0);
    expect(host.querySelector(`[data-region="${id}"]`)).not.toBeNull();
  });

  it('スマホの全景でも局地の色は見え、拡大時も実座標を保つ（#428）', async () => {
    await page.viewport(390, 844);
    host.style.cssText = 'width: 390px; height: 600px';
    const state = structuredClone(NATIONAL_SHORT().world);
    const base = fullView(NATIONAL_GEO);
    const mark = () => host.querySelector<SVGPathElement>('[data-territory="tosa_okou"][data-local-site]');
    const render = (k: number) => root.render(<IncidentMap state={state} geo={NATIONAL_GEO}
      compact view={{ ...base, k }} monthEvents={[]} changedRegions={[]} />);
    const point = NATIONAL_GEO.sites.tosa_okou.marker!;
    render(1);
    await expect.poll(() => mark()?.getBoundingClientRect().width ?? 0).toBeGreaterThanOrEqual(11);
    render(1.85);
    await expect.poll(() => (host.querySelector('.camera') as SVGGElement)?.style.transform).toContain('scale(1.85)');
    const bbox = mark()!.getBBox();
    expect(bbox.x + bbox.width / 2).toBeCloseTo(point[0], 1);
    expect(bbox.y + bbox.height / 2).toBeCloseTo(point[1], 1);
    expect(mark()!.getBoundingClientRect().width).toBeGreaterThanOrEqual(11);
  });

  it('第四次川中島: 上杉の作戦の矢印の題が、勢力名と出発地・目標になる', async () => {
    const def = NATIONAL_SHORT();
    const state = { ...def.world, campaigns: { c1: camp('uesugi', 'echigo', 'shinano_north', 'marching') } } as unknown as State;
    root.render(<IncidentMap state={state} geo={NATIONAL_GEO} monthEvents={[]} changedRegions={[]} />);
    await expect.poll(() => arrowTitles().length).toBe(1);
    expect(arrowTitles()[0]).toMatch(/越後長尾.*進軍中/);
    expect(arrowTitles()[0]).not.toContain('（仮）');
    expect(arrowTitles()[0]).toContain('越後→北信濃');
  });

  it('名跡継承（1561-04）の前後で、上杉の勢力名の表示が切り替わる', async () => {
    const def = NATIONAL_SHORT();
    const at = (month: number) => ({ ...def.world, current_month: month, campaigns: { c1: camp('uesugi', 'echigo', 'shinano_north', 'marching') } } as unknown as State);
    root.render(<IncidentMap state={at(1561 * 12 + 3)} geo={NATIONAL_GEO} monthEvents={[]} changedRegions={[]} />);
    await expect.poll(() => arrowTitles()[0]).toMatch(/^越後長尾/);
    root.render(<IncidentMap state={at(1561 * 12 + 4)} geo={NATIONAL_GEO} monthEvents={[]} changedRegions={[]} />);
    await expect.poll(() => arrowTitles()[0]).toMatch(/^上杉/);
  });

  it('無領勢力のチップと関係線は描かれず、領地を戻すと再び現れる', async () => {
    const def = NATIONAL_SHORT();
    const landless = structuredClone(def.world);
    for (const region of Object.values(landless.regions)) {
      if (region.controller === 'imagawa') region.controller = 'matsudaira';
    }
    const headName = landless.persons[landless.factions.imagawa.head!].name!;
    const personTexts = () => [...host.querySelectorAll('.chip.person text')].map((n) => n.textContent);
    const relationTitles = () => [...host.querySelectorAll('.relation title')].map((n) => n.textContent ?? '');

    const odaHead = landless.persons[landless.factions.oda.head!].name!;
    for (const geo of [NATIONAL_GEO, CHUBU_GEO]) {
      root.render(<IncidentMap state={landless} geo={geo} monthEvents={[]} changedRegions={[]} />);
      await expect.poll(() => personTexts().includes(odaHead) && !personTexts().includes(headName)).toBe(true);
      expect(relationTitles().filter((t) => t.includes('今川'))).toStrictEqual([]);

      const restored = structuredClone(landless);
      restored.regions.suruga.controller = 'imagawa';
      root.render(<IncidentMap state={restored} geo={geo} monthEvents={[]} changedRegions={[]} />);
      await expect.poll(() => personTexts().includes(headName)).toBe(true);
      expect(relationTitles().some((t) => t.includes('今川'))).toBe(true);
    }
  });
});

describe('地図シート', () => {
  it('中部と全国の視点を別々に保持し、表示中のシートを全景に戻せる', async () => {
    await page.viewport(1366, 768);
    root.render(<IncidentViewer worlds={fixtureSource(NATIONAL_SHORT())} />);
    await computed();
    const national = page.getByRole('button', { name: '全国', exact: true });
    const chubu = page.getByRole('button', { name: '中部', exact: true });
    const camera = () => (host.querySelector('.camera') as SVGGElement)?.style.transform;
    const dimensions = () => host.querySelector('svg.map')?.getAttribute('viewBox');
    const nationalBox = `0 0 ${projections.national.width} ${projections.national.height}`;
    const chubuBox = `0 0 ${projections.chubu.width} ${projections.chubu.viewportHeight}`;
    await expect.element(national).toHaveAttribute('aria-pressed', 'true');
    expect(dimensions()).toBe(nationalBox);
    const region = page.getByRole('button', { name: '陸奥の詳細', exact: true });
    const regionControl = page.getByRole('combobox', { name: '地域・城を選ぶ' });
    await region.click();
    await expect.element(regionControl).toHaveValue('mutsu');
    const month = page.getByRole('slider', { name: '表示月' });
    const selectedMonth = (month.element() as HTMLInputElement).value;
    await page.getByRole('button', { name: '近接' }).click();
    await expect.poll(camera).toContain('scale(1.85)');
    const svg = host.querySelector('svg.map')!;
    const [width, height] = [projections.national.width, projections.national.height];
    const bounds = svg.getBoundingClientRect();
    const unit = Math.min(bounds.width / width, bounds.height / height);
    const cameraX = () => new DOMMatrix(camera()).e;
    const zoomedX = cameraX();
    svg.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 50 }));
    svg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, clientX: 80 }));
    await expect.poll(() => (cameraX() - zoomedX) * unit).toBeCloseTo(30, 2);
    const nationalCamera = camera();
    await chubu.click();
    await expect.element(chubu).toHaveAttribute('aria-pressed', 'true');
    expect(dimensions()).toBe(chubuBox);
    expect(region.query()).toBeNull();
    await expect.element(regionControl).toHaveValue('mutsu');
    await expect.element(month).toHaveValue(selectedMonth);
    await expect.poll(camera).toBe('translate(0px, 0px) scale(1)');
    await page.getByRole('button', { name: '広域' }).click();
    await expect.poll(camera).toContain('scale(0.85)');
    await national.click();
    await expect.poll(camera).toBe(nationalCamera);
    expect(host.querySelector('[data-region="mutsu"] .select-ring')).not.toBeNull();
    await chubu.click();
    await expect.poll(camera).toContain('scale(0.85)');
    await page.getByRole('button', { name: '標準', exact: true }).click();
    await expect.poll(camera).toBe('translate(0px, 0px) scale(1)');
  });

  it.each([[390, 844], [390, 664], [844, 390]])('スマホ %i×%i の全国図は、「近接」で名札が読める大きさになる（docs/decisions/2027-01-02_phone-near-zoom.md）', async (width, height) => {
    await page.viewport(width, height);
    root.render(<IncidentViewer worlds={fixtureSource(NATIONAL_SHORT())} />);
    await computed();
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const svg = host.querySelector<SVGSVGElement>('svg.map')!;
    const camera = () => host.querySelector<SVGGElement>('.camera')!;
    const settle = () => Promise.all(camera().getAnimations().map((a) => a.finished));
    const scale = () => new DOMMatrix(camera().style.transform).a;
    /** 名札の字の、画面上の大きさ */
    const label = () => 11.5 * host.querySelector<SVGTextElement>('[data-region="kai"] .chip text')!.getScreenCTM()!.a;
    const centered = ([x, y]: readonly [number, number]) => {
      const r = svg.getBoundingClientRect();
      const at = new DOMPoint(x, y).matrixTransform(camera().getScreenCTM()!);
      expect(at.x).toBeCloseTo(r.left + r.width / 2, 0);
      expect(at.y).toBeCloseTo(r.top + r.height / 2, 0);
    };
    await button('近接').click();
    await expect.poll(scale).toBeGreaterThan(1.85);
    await settle();
    expect(label()).toBeGreaterThan(9);
    await expect.element(button('近接')).toHaveAttribute('aria-pressed', 'true');
    await expect.element(button('標準')).toHaveAttribute('aria-pressed', 'false');
    // 全国図の真ん中は海なので、何も選んでいなければ見出しの勢力（武田）の本拠へ寄る
    centered(NATIONAL_GEO.anchors.takeda.at);

    // 動かした後は見ている所を保つ
    svg.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, clientX: 50 }));
    svg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, isPrimary: true, buttons: 1, clientX: 90 }));
    svg.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, isPrimary: true, clientX: 90 }));
    await settle();
    const moved = camera().style.transform;
    await button('近接').click();
    await settle();
    expect(camera().style.transform).toBe(moved);

    // 選んだ地域があれば、そこへ寄る
    await button('標準').click();
    await settle();
    // 実際の操作と同じく、押し下げてから離す（直前のドラッグの続きと見なされないように）
    const izumo = host.querySelector('[aria-label="出雲の詳細"]')!;
    izumo.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, clientX: 50 }));
    izumo.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, isPrimary: true, clientX: 50 }));
    izumo.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await expect.poll(() => host.querySelector('[data-region="izumo"] .select-ring')).not.toBeNull();
    await button('近接').click();
    await settle();
    centered(NATIONAL_GEO.sites.izumo.display);

    // 中部シートの倍率は変えない
    await button('中部').click();
    await expect.element(button('中部')).toHaveAttribute('aria-pressed', 'true');
    await button('近接').click();
    await expect.poll(() => camera().style.transform).toContain('scale(1.85)');
  });

  it('桶狭間版にはシートの操作を表示しない', async () => {
    root.render(<IncidentViewer worlds={fixtureSource(OKEHAZAMA_SHORT())} />);
    await computed();
    await expect.element(page.getByRole('group', { name: 'ズーム段階' })).toBeVisible();
    expect(page.getByRole('group', { name: '地図シート' }).query()).toBeNull();
  });
});

describe('地図カメラ', () => {
  for (const geo of [NATIONAL_GEO, CHUBU_GEO, OKEHAZAMA_GEO]) {
    it.each([[1366, 768], [390, 844], [844, 390]])(geo.id + ' %i×%i で地点がカードの上に見える', async (width, height) => {
      await page.viewport(width, height);
      const def = geo === OKEHAZAMA_GEO ? OKEHAZAMA_SHORT() : NATIONAL_SHORT();
      root.render(<IncidentViewer worlds={fixtureSource(def)} />);
      await computed();
      if (geo === CHUBU_GEO) {
        const chubu = page.getByRole('button', { name: '中部', exact: true });
        await chubu.click();
        await expect.element(chubu).toHaveAttribute('aria-pressed', 'true');
      }
      await page.getByRole('button', { name: '次の月' }).click();
      await expect.poll(() => host.querySelector('.cutin[data-focused]')).toBeTruthy();
      const camera = host.querySelector<SVGGElement>('.camera')!;
      await Promise.all(camera.getAnimations().map((a) => a.finished));
      const point = new DOMPoint(...sitePoint(geo, 'okehazama')).matrixTransform(camera.getScreenCTM()!);
      const svg = camera.ownerSVGElement!.getBoundingClientRect();
      expect(point.x).toBeCloseTo(svg.left + svg.width / 2, 0);
      expect(point.y).toBeCloseTo(svg.top + svg.height * 0.28, 0);
      expect(point.y).toBeLessThan(host.querySelector('.cutin-panel')!.getBoundingClientRect().top);
    });
  }

  it('ピンチの中点・上下限、指を離した後のドラッグとクリック抑止', async () => {
    await page.viewport(1366, 768);
    root.render(<IncidentViewer worlds={fixtureSource(OKEHAZAMA_SHORT())} />);
    await computed();
    await page.getByRole('tab', { name: '地域・城' }).click();
    await expect.poll(() => host.querySelector('svg.map')).toBeTruthy();
    const svg = host.querySelector<SVGSVGElement>('svg.map')!;
    const camera = host.querySelector<SVGGElement>('.camera')!;
    const matrix = () => new DOMMatrix(camera.style.transform);
    const r = svg.getBoundingClientRect();
    const unit = Math.min(r.width / OKEHAZAMA_GEO.width, r.height / OKEHAZAMA_GEO.viewportHeight);
    const send = (type: string, id: number, x: number, primary = false) =>
      svg.dispatchEvent(new PointerEvent(type, {
        pointerId: id, buttons: 1, isPrimary: primary, clientX: r.left + r.width / 2 + x, clientY: 100,
      }));
    send('pointerdown', 1, 0, true);
    send('pointerdown', 2, 50);
    send('pointermove', 2, 100);
    await expect.poll(() => matrix().a).toBe(2);
    const center = OKEHAZAMA_GEO.width / 2;
    const offset = () => (matrix().e + center * matrix().a - center) * unit;
    expect(offset()).toBeCloseTo(0, 2);
    send('pointermove', 2, 250);
    await expect.poll(() => matrix().a).toBe(4);
    expect(offset()).toBeCloseTo(25, 2);
    send('pointermove', 2, 10);
    await expect.poll(() => camera.style.transform).toContain('scale(0.85)');
    send('pointerup', 2, 10);
    const before = offset();
    send('pointermove', 1, 20);
    await expect.poll(offset).toBeCloseTo(before + 20, 2);
    send('pointerup', 1, 20);
    const control = page.getByRole('combobox', { name: '地域・城を選ぶ' });
    const selected = (control.element() as HTMLSelectElement).value;
    svg.querySelector('[aria-label="美濃の詳細"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await expect.element(control).toHaveValue(selected);
    send('pointerdown', 3, 0, true);
    send('pointerdown', 4, 50, true);
    send('pointermove', 4, 80);
    await expect.poll(offset).toBeCloseTo(before + 50, 2);
    expect(camera.style.transform).toContain('scale(0.85)');
  });

  it('ホイールと Ctrl＋ホイールはカーソル下の地点を保つ', async () => {
    await page.viewport(1366, 768);
    root.render(<IncidentViewer worlds={fixtureSource(OKEHAZAMA_SHORT())} />);
    await computed();
    await expect.poll(() => host.querySelector('svg.map')).toBeTruthy();
    const svg = host.querySelector('svg.map')!;
    const camera = host.querySelector<SVGGElement>('.camera')!;
    const cursor = new DOMPoint(125, 162);
    const point = () => cursor.matrixTransform(camera.getScreenCTM()!.inverse());
    const anchor = point();
    for (const ctrlKey of [false, true]) {
      const wheel = new WheelEvent('wheel', { ctrlKey, deltaY: -20, cancelable: true, clientX: cursor.x, clientY: cursor.y });
      svg.dispatchEvent(wheel);
      expect(wheel.defaultPrevented).toBe(true);
      await expect.poll(() => new DOMMatrix(camera.style.transform).a).toBeCloseTo(ctrlKey ? 1.12 * Math.exp(0.2) : 1.12);
      expect(point().x).toBeCloseTo(anchor.x, 1);
      expect(point().y).toBeCloseTo(anchor.y, 1);
    }
  });
});
