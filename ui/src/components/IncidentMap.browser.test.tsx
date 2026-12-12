/** 地図の部品テスト（L3）。状態は fixture（世界の初期状態に手を加えたもの）を props で渡し、世界は走らせない。 */
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../styles/tokens.css';
import '../styles/layout.css';
import '../styles/animations.css';
import '../styles/incident.css';
import type { Incident, State } from '../engine/incident/index.ts';
import projection from '../../../data/national/map_projection.json';
import coordinates from '../../../data/national/map_sites.json';
import { NATIONAL_GEO } from '../data/geography.national.ts';
import { INITIAL_STATE as WORLD } from '../test-fixtures/uiState.ts';
import { NATIONAL_SHORT } from '../test-fixtures/worlds.ts';
import { IncidentMap } from './StrategicMap';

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
      x: (lon - projection.west) * projection.lonUnit,
      y: (projection.north - lat) * projection.latUnit,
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

    const castle = host.querySelector<SVGCircleElement>('[data-region="owari"] circle.keep')!;
    const camera = host.querySelector<SVGGElement>('.camera')!;
    expectPoint(new DOMPoint().matrixTransform(camera.getCTM()!.inverse().multiply(castle.getCTM()!)), owari);
    const [x, y] = NATIONAL_GEO.sites.owari.display;
    expect(host.querySelector('.infiltration')?.getAttribute('transform')).toBe(`translate(${x} ${y + 84})`);
  });

  it('第四次川中島: 仮勢力の作戦の矢印の題が、仮の表記と出発地・目標になる', async () => {
    const def = NATIONAL_SHORT();
    const state = { ...def.world, campaigns: { c1: camp('uesugi', 'echigo', 'shinano_north', 'marching') } } as unknown as State;
    root.render(<IncidentMap state={state} geo={NATIONAL_GEO} monthEvents={[]} changedRegions={[]} />);
    await expect.poll(() => arrowTitles().length).toBe(1);
    expect(arrowTitles()[0]).toMatch(/越後長尾（仮）.*進軍中/);
    expect(arrowTitles()[0]).toContain('越後→北信濃');
  });

  it('名跡継承（1561-04）の前後で、上杉の勢力名の表示が切り替わる', async () => {
    const def = NATIONAL_SHORT();
    const at = (month: number) => ({ ...def.world, current_month: month, campaigns: { c1: camp('uesugi', 'echigo', 'shinano_north', 'marching') } } as unknown as State);
    root.render(<IncidentMap state={at(1561 * 12 + 3)} geo={NATIONAL_GEO} monthEvents={[]} changedRegions={[]} />);
    await expect.poll(() => arrowTitles()[0]).toMatch(/^越後長尾（仮）/);
    root.render(<IncidentMap state={at(1561 * 12 + 4)} geo={NATIONAL_GEO} monthEvents={[]} changedRegions={[]} />);
    await expect.poll(() => arrowTitles()[0]).toMatch(/^上杉（仮）/);
  });
});
