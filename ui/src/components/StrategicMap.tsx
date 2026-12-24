import { eventView } from './mapCamera';
import { useId, type KeyboardEvent } from 'react';
import { OKEHAZAMA_GEO, sitePoint, type GeoSet, type Point, type Site } from '../data/geography';
import { FACTIONS } from '../data/metadata';
import { factionAnchor } from '../adapter/incidentView.ts';
import { IncidentConfig, type Incident, type State } from '../engine/incident/index.ts';
import { factionLabel, RELATION_LABELS, regionLabel } from '../engine/integration/text.ts';
import { CrestMark } from './Crest';
import { MapPlaces, MapRoads, MapTerrain, usePanZoom } from './MapBase';

export type LayerKey = 'territory' | 'ghost' | 'roads' | 'castles' | 'persons';
export type Layers = Record<LayerKey, boolean>;
export const ALL_LAYERS: Layers = { territory: true, ghost: true, roads: true, castles: true, persons: true };
export const GHOST_LEVELS = { 濃い: 1, 標準: 0.75, 薄い: 0.4, オフ: 0 } as const;
export type GhostLevel = keyof typeof GHOST_LEVELS;
export interface View { cx: number; cy: number; k: number }
export const fullView = (geo: GeoSet): View => ({ cx: geo.width / 2, cy: geo.viewportHeight / 2, k: 1 });

export type Selection =
  | { kind: 'region' | 'person' | 'faction'; id: string }
  | null;

const activate = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fn();
  }
};

const sameRelation = (a: { between: string[]; kind: string }, b: { between: string[]; kind: string }) =>
  a.kind === b.kind && a.between.every((x) => b.between.includes(x));

const arrow = (from: Point, to: Point) => {
  const mx = (from[0] + to[0]) / 2 + (to[1] - from[1]) * 0.12;
  const my = (from[1] + to[1]) / 2 - (to[0] - from[0]) * 0.12;
  const dx = to[0] - mx;
  const dy = to[1] - my;
  const len = Math.hypot(dx, dy) || 1;
  const end: Point = [to[0] - (dx / len) * 16, to[1] - (dy / len) * 16];
  return `M${from[0]} ${from[1]}Q${mx} ${my} ${end[0]} ${end[1]}`;
};

function Castle({ site }: { site: Site }) {
  if (site.kind === 'toride') {
    return <path className="keep" d="M-9 9L-6-5H6L9 9ZM-9-5H9L0-13Z" />;
  }
  if (site.kind === 'area') return <circle className="keep" r="7" />;
  const big = site.kind === 'honjo' ? 1.25 : 1;
  return <path className="keep" transform={`scale(${big})`} d="M-12 9V1H-8V-5H-11L0-14L11-5H8V1H12V9ZM-3 9V3H3V9Z" />;
}

/** 独立勢力は台帳にないので、代わりの配色と人物名の頭文字を使う。 */
function factionMeta(faction: string, state?: Pick<State, 'persons'>) {
  if (FACTIONS[faction]) return FACTIONS[faction];
  return { main: '#6b5b47', accent: '#f5efe2', short: Array.from(factionLabel(faction, state))[0] };
}

function Flag({ faction, ghost = false, state }: { faction: string; ghost?: boolean; state?: Pick<State, 'persons'> }) {
  const meta = factionMeta(faction, state);
  return (
    <g className={ghost ? 'ghost-flag' : 'flag'}>
      <line x1="0" y1="6" x2="0" y2="-30" />
      <g className="cloth">
        <rect x="1" y="-30" width="17" height="21" fill={ghost ? 'none' : meta.main} stroke={ghost ? '#d4af37' : meta.accent} strokeWidth="1.5" />
        <text x="9.5" y="-15" textAnchor="middle" fill={ghost ? '#8a6a12' : meta.accent}>{meta.short}</text>
      </g>
    </g>
  );
}

/** 占領の完了月数。設定は固定値なので、描画ごとに IncidentConfig を作らない。 */
const CONSOLIDATION_MONTHS = new IncidentConfig().CONSOLIDATION_MONTHS;

const PHASES: Record<string, string> = { marching: '進軍中', occupying: '占領中', besieging: '攻囲中', retreating: '撤退中' };

interface Arrow {
  key: string;
  attacker: string;
  origin: string;
  target: string;
  back: boolean;
  label: string;
}

/**
 * 月末に残る作戦と、当月中に出陣・撤退した作戦の矢印。
 * 出陣から撤退までが同じ月で終わる作戦は月末状態に現れないので、年代記から補う。
 */
function campaignArrows(state: State, monthEvents: Incident[]): Arrow[] {
  const active = Object.entries(state.campaigns).filter(([, c]) => c.phase in PHASES).map(([cid, c]) => ({
    key: cid, attacker: c.attacker, origin: c.origin, target: c.target, back: c.phase === 'retreating',
    label: `${factionLabel(c.attacker, state)} ${PHASES[c.phase]} ${c.troops_active}兵${c.supply_line_ok ? '' : ' ⚠補給切れ'}`,
  }));
  const moved = monthEvents.flatMap((i) => {
    const back = i.kind === 'retreat';
    if (!back && i.kind !== 'invasion_launched') return [];
    const c = state.campaigns[i.campaign_id!];
    // 月末状態の矢印が同じ向きに出る作戦は足さない（占領中も往路）
    if (!c || (back ? c.phase === 'retreating' : c.phase === 'marching' || c.phase === 'occupying' || c.phase === 'besieging')) return [];
    const troops = back ? i.pre_state_ref.attacker_troops : i.outcome.troops;
    return [{
      key: i.incident_id, attacker: c.attacker, origin: c.origin, target: c.target, back,
      label: `${factionLabel(c.attacker, state)} 当月${back ? '撤退' : '出陣'} ${troops}兵`,
    }];
  });
  return [...active, ...moved];
}

const arrowKey = (a: Arrow) => [a.attacker, a.origin, a.target, a.back].join('|');

/** 往路は上、復路は下に膨らませる。同じ向きの中では順にずらす（チップは lift の半分だけ動くので、高さ24より広く取る）。 */
function arrowShape(geo: GeoSet, a: Arrow, i: number, arrows: Arrow[]) {
  const from = sitePoint(geo, a.back ? a.target : a.origin);
  const to = sitePoint(geo, a.back ? a.origin : a.target);
  const rank = arrows.slice(0, i).filter((x) => x.back === a.back).length;
  const lift = (a.back ? 1 : -1) * (70 + rank * 52);
  const control: Point = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 + lift];
  const chip: Point = [control[0], (from[1] + to[1]) / 2 + lift / 2];
  return { d: `M${from[0]} ${from[1]}Q${control[0]} ${control[1]} ${to[0]} ${to[1]}`, chip };
}

interface IncidentMapProps {
  state: State;
  /** 地図の座標・地形。未指定は桶狭間の縦切り。 */
  geo?: GeoSet;
  monthEvents: Incident[];
  changedRegions: string[];
  /** 同じ seed・振幅の無介入の世界（史実ではない）。 */
  ghost?: State;
  ghostEvents?: Incident[];
  ghostLevel?: GhostLevel;
  diffOnly?: boolean;
  layers?: Layers;
  view?: View;
  focus?: Point | null;
  onView?: (v: View) => void;
  selection?: Selection;
  onSelect?: (s: Selection) => void;
  onRelation?: (between: string[]) => void;
}

/** 発生型エンジンの地図。進行中の作戦（矢印）・占領と浸透の進捗・無介入の世界との違いを重ねる。 */
export function IncidentMap(p: IncidentMapProps) {
  const { state, monthEvents, changedRegions, ghost = p.state, layers = ALL_LAYERS, geo = OKEHAZAMA_GEO, view = fullView(geo) } = p;
  const uid = useId().replace(/:/g, '');
  const height = geo.viewportHeight;
  const { svgRef, dragging, moved, unit, svgHeight } = usePanZoom(view, geo, p.focus ? undefined : p.onView);
  const { cx, cy, k } = p.focus && svgHeight ? eventView(geo, view, p.focus, unit, svgHeight) : view;
  const ghostOpacity = layers.ghost ? GHOST_LEVELS[p.ghostLevel ?? '標準'] : 0;
  const dim = (same: boolean) => (p.diffOnly && same ? 0.3 : 1);
  const button = (label: string, pick: () => void) =>
    ({ role: 'button', tabIndex: 0, 'aria-label': label, onClick: () => !moved() && pick(), onKeyDown: activate(pick) });

  // 境界線を持つシートは面の並び順に塗る（局地拠点の印が最後）。ほかのシートは地域の順。
  const shapeOrder = Object.keys(geo.borders ? geo.shapes : state.regions);

  // 両端の拠点が表示中のシートにある作戦を描く。
  const arrows = campaignArrows(state, monthEvents).filter((a) => geo.sites[a.origin] && geo.sites[a.target]);
  const current = new Set(arrows.map(arrowKey));
  const ghostArrows = campaignArrows(ghost, p.ghostEvents ?? []).filter((a) => !current.has(arrowKey(a)) && geo.sites[a.origin] && geo.sites[a.target]);
  const lost = ghost.relations.filter((g) => !state.relations.some((r) => sameRelation(r, g)));
  const infiltrations = Object.values(state.infiltrations ?? {}).filter((i) => i.phase === 'active' && geo.sites[i.target_region]);

  const relationLine = (r: { between: string[]; kind: string }, world: State, ghostLine: boolean) => {
    const [a, b] = r.between.map((f) => factionAnchor(world, f, geo));
    if (!a || !b) return null;
    const label = `${r.between.map((f) => factionLabel(f, world)).join('・')}: ${
      ghostLine ? '無介入の' : ''}${RELATION_LABELS[r.kind] ?? r.kind}`;
    return (
      <g key={`${ghostLine}-${r.between.join()}-${r.kind}`} className={`relation ${ghostLine ? 'lost' : r.kind}`}
        {...(p.onRelation ? button(label, () => p.onRelation!(r.between)) : {})}>
        <title>{label}</title>
        <path className="relation-hit" d={arrow(a, b)} />
        <path d={arrow(a, b)} markerEnd={r.kind === 'subordinate' && !ghostLine ? `url(#${uid}-sub)` : undefined} />
      </g>
    );
  };

  // 地域ラベル（チップ）の表示制御。全国の俯瞰では、画面上の大きさが一定になるよう
  // 拡大率に応じてチップを逆補正し、優先度の低いラベルから間引く。
  // 優先度: 選択中 > 変化した地域 > 勢力の本拠（代表点の地域） > 支配下 > その他。
  // 本拠までは常に出す。重なり検査は人物チップと全優先度の地域チップが対象で、
  // 本拠同士が隣り合う場合（西上野と東上野など）も、人物に被る場合（南信濃と武田信玄など）もずらす。
  // チップの幅は文字列に合わせる（固定幅だと短い地名でも場所を取り、重なりの原因になる）。
  const chipScale = Math.min(1.5, Math.max(0.65, 1.5 / k));
  const chipText = (id: string, r: State['regions'][string]): string => {
    const site = geo.sites[id];
    const label = geo.overview && site?.kind === 'area' ? site.name : regionLabel(id);
    return `${label}（${factionLabel(r.controller, state)}）`;
  };
  const chipWidth = (text: string): number =>
    Array.from(text).reduce((w, ch) => w + (ch.codePointAt(0)! > 0xff ? 11.5 : 6.5), 18);
  // 当主と選択中の人物。同じ代表点に重なる分は上へ積む。
  // 全国の俯瞰では、代表点が近い別勢力の人物チップ同士も上へずらして避ける。
  const stacked: Record<string, number> = {};
  const rawChips = Object.entries(state.factions).filter(([, f]) => f.exists).flatMap(([fid, f]) => {
    const at = factionAnchor(state, fid, geo);
    if (!at) return [];
    return Object.entries(state.persons)
      .filter(([id, m]) => m.faction === fid && m.alive
        && (id === f.head || (p.selection?.kind === 'person' && p.selection.id === id)))
      .map(([id, m]) => {
        const n = (stacked[at.join()] = (stacked[at.join()] ?? 0) + 1) - 1;
        return { id, fid, name: m.name ?? id, x: at[0] - 30, y: at[1] - 46 - n * 20 };
      });
  });
  const personBox = (c: { name: string; x: number; y: number }) => ({
    x: c.x + (c.name.length * 6 + 3) * chipScale,
    y: c.y,
    hw: (c.name.length * 6 + 13) * chipScale,
  });
  const chips: typeof rawChips = [];
  const settledPersonBoxes: { x: number; y: number; hw: number }[] = [];
  for (const c of rawChips) {
    if (!geo.overview) { chips.push(c); continue; }
    const box = personBox(c);
    let { y } = c;
    for (let bump = 0; bump < 4; bump++) {
      if (!settledPersonBoxes.some((ob) => Math.abs(ob.x - box.x) < ob.hw + box.hw && Math.abs(ob.y - y) < 18 * chipScale)) break;
      y -= 20;
    }
    chips.push({ ...c, y });
    settledPersonBoxes.push({ ...box, y });
  }
  const visibleChips = ((): Map<string, [number, number]> | null => {
    if (!geo.overview) return null;
    const tier = k < 1.4 ? 3 : 4;
    const priority = (id: string, r: State['regions'][string]): number => {
      if (p.selection?.kind === 'region' && p.selection.id === id) return 0;
      if (changedRegions.includes(id)) return 1;
      if (r.controller && geo.anchors[r.controller]?.region === id) return 2;
      return r.controller ? 3 : 4;
    };
    const entries = Object.entries(state.regions)
      .filter(([id, r]) => geo.sites[id] && priority(id, r) <= tier)
      .sort((a, b) => priority(a[0], a[1]) - priority(b[0], b[1]) || (a[0] < b[0] ? -1 : 1));
    // 人物チップの場所は先に障害物として置く（地域チップが人物に被らないように）。
    const placed: { x: number; y: number; hw: number }[] = layers.persons ? [...settledPersonBoxes] : [];
    const visible = new Map<string, [number, number]>();
    // 重なる場合はずらして置く（人物チップの積み上げと同じ発想）。上下だけでは
    // 密集地（近江・美濃・四国）で置き場が尽きるため、斜めも候補に入れる。
    // 本拠など優先度の高いものも重なり検査の対象にし、ずらし切れない場合だけ
    // 元の位置に重ねて出す（隠すより読める）。それ以外は、ずらし切れない分を隠す。
    const offsets: [number, number][] = [
      [0, 0], [0, 26], [0, -26], [34, 14], [-34, 14], [34, -14], [-34, -14], [0, 52], [0, -52],
    ];
    for (const [id, r] of entries) {
      const [x, y] = geo.sites[id].display;
      const hw = (chipWidth(chipText(id, r)) / 2 + 3) * chipScale;
      const pri = priority(id, r);
      let done = false;
      let best: { odx: number; ody: number; score: number } | null = null;
      for (const [odx, ody] of offsets) {
        const cx = x + odx * chipScale;
        const cy = y + 26 + ody * chipScale;
        // 重なり量（面積）も数える。空きが無いときの置き場所選びに使う。
        let score = 0;
        for (const q of placed) {
          const ox = q.hw + hw - Math.abs(q.x - cx);
          const oy = 26 * chipScale - Math.abs(q.y - cy);
          if (ox > 0 && oy > 0) score += ox * oy;
        }
        if (score === 0) {
          placed.push({ x: cx, y: cy, hw });
          visible.set(id, [odx * chipScale, ody * chipScale]);
          done = true;
          break;
        }
        if (!best || score < best.score) best = { odx, ody, score };
      }
      if (!done && pri <= 3 && best) {
        // 空きが無い場合は、最も重なりの小さい位置に置く（元の位置に重ねるより読める）。
        // 支配下の地域（優先度3）までを対象にする。南信濃のように、空きが無いだけで
        // 名前が消えると、どの勢力の領地か分からなくなるため。
        placed.push({ x: x + best.odx * chipScale, y: y + 26 + best.ody * chipScale, hw });
        visible.set(id, [best.odx * chipScale, best.ody * chipScale]);
      }
    }
    return visible;
  })();

  return (
    <svg ref={svgRef} className={dragging ? 'map dragging' : 'map'} viewBox={`0 0 ${geo.width} ${height}`} role="group"
      aria-label="勢力図と進行中の作戦">
      <defs>
        <pattern id={`${uid}-ghost`} width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line y2="10" stroke="#d4af37" strokeWidth="3" />
        </pattern>
        <marker id={`${uid}-march`} viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto">
          <path d="M0 0L10 5L0 10Z" fill="context-stroke" />
        </marker>
        <marker id={`${uid}-sub`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="9" markerHeight="9" orient="auto">
          <path d="M0 0L10 5L0 10" fill="none" stroke="#3b3128" strokeWidth="2" />
        </marker>
        <clipPath id={`${uid}-land`}><path d={geo.land} clipRule="evenodd" /></clipPath>
      </defs>
      <rect width={geo.width} height={height} className="sea" />
      <g className="camera" style={{ transform: `translate(${geo.width / 2 - cx * k}px, ${height / 2 - cy * k}px) scale(${k})` }}>
        <MapTerrain clipId={`${uid}-land`} geo={geo}
          provinceOpacity={0.2 * Math.max(0, Math.min(1, 1.7 - k))} />

        {layers.territory && (
          <g aria-hidden="true" clipPath={`url(#${uid}-land)`}>
            {shapeOrder.map((id) => {
              const r = state.regions[id];
              if (!geo.shapes[id] || !r?.controller) return null;
              const meta = factionMeta(r.controller, state);
              return (
                <path key={id} data-territory={id} d={geo.shapes[id]} fillRule="evenodd" fill={meta.main} fillOpacity="0.5"
                  stroke={geo.borders ? undefined : meta.main} strokeOpacity="0.55" strokeWidth="1.2"
                  opacity={dim(ghost.regions[id]?.controller === r.controller)} />
              );
            })}
          </g>
        )}

        {layers.territory && geo.borders && (
          <g aria-hidden="true" clipPath={`url(#${uid}-land)`}>
            {geo.borders.map((b) => (
              <path key={`${b.a}~${b.b}`} data-border={`${b.a}~${b.b}`} className={`region-border ${b.kind}`} d={b.d} />
            ))}
          </g>
        )}

        {ghostOpacity > 0 && (
          <g opacity={ghostOpacity} aria-hidden="true" className="ghost-layer">
            <g clipPath={geo.terrainPaths ? `url(#${uid}-land)` : undefined}>
              {shapeOrder
                .filter((id) => geo.shapes[id] && state.regions[id] && ghost.regions[id]?.controller !== state.regions[id].controller)
                .map((id) => <path key={id} className="ghost-area" d={geo.shapes[id]} fillRule="evenodd" fill={`url(#${uid}-ghost)`} />)}
            </g>
            {ghostArrows.map((a, i, all) => (
              <path key={a.key} className="march ghost-march" d={arrowShape(geo, a, i, all).d} markerEnd={`url(#${uid}-march)`} />
            ))}
          </g>
        )}

        {layers.roads && (
          <g>
            <MapRoads geo={geo} />
            {arrows.map((a, i, all) => {
              const { d, chip } = arrowShape(geo, a, i, all);
              return (
                <g key={a.key} className="campaign">
                  <title>{`${a.label}（${regionLabel(a.origin)}→${regionLabel(a.target)}）`}</title>
                  <path className="march" markerEnd={`url(#${uid}-march)`} stroke={factionMeta(a.attacker, state).main}
                    strokeDasharray={a.back ? '14 8' : undefined} d={d} />
                  <g transform={`translate(${chip[0]} ${chip[1]})`} className="chip">
                    <rect x="-95" y="-13" width="190" height="24" rx="3" />
                    <text textAnchor="middle" y="4">{a.label}</text>
                  </g>
                </g>
              );
            })}
          </g>
        )}

        {layers.castles && <g>{state.relations.map((r) => relationLine(r, state, false))}</g>}
        {ghostOpacity > 0 && <g opacity={ghostOpacity}>{lost.map((r) => relationLine(r, ghost, true))}</g>}

        <MapPlaces geo={geo} />

        {layers.castles && Object.entries(state.regions).map(([id, r]) => {
          const site = geo.sites[id];
          if (!site) return null;
          const label = geo.overview && site.kind === 'area' ? site.name : regionLabel(id);
          const [x, y] = site.display;
          const [dx, dy] = site.marker ? [site.marker[0] - x, site.marker[1] - y] : [0, 0];
          const select = () => p.onSelect?.({ kind: 'region', id });
          const displaced = dx !== 0 || dy !== 0;
          const progress = Math.min(r.occupation_months, CONSOLIDATION_MONTHS);
          const was = ghost.regions[id]?.controller;
          const differs = was !== r.controller;
          return (
            <g key={id} transform={`translate(${x} ${y})`} data-region={id} className="castle" opacity={dim(!differs)}>
              {displaced && <line className="site-leader" x1={dx} y1={dy} x2="0" y2="0" />}
              <g transform={site.marker ? `translate(${dx} ${dy})` : undefined}>
                {changedRegions.includes(id) && <circle className="iv-changed" r="34" />}
                {p.selection?.kind === 'region' && p.selection.id === id && <circle className="select-ring" r="22" />}
                {displaced ? (
                  <>
                    <circle className="keep" r="3" />
                    {p.onSelect && <circle className="hit" r="5" onClick={() => !moved() && select()} />}
                  </>
                ) : <Castle site={site} />}
              </g>
              {displaced && <Castle site={site} />}
              {site.showCastleName && (
                <text className="castle-name" x={site.label === 'left' ? -28 : 28} y="-12"
                  textAnchor={site.label === 'left' ? 'end' : 'start'}>{site.name}</text>
              )}
              {r.controller && <g transform="translate(14 0)"><Flag faction={r.controller} state={state} /></g>}
              {differs && was && ghostOpacity > 0 && (
                <g transform="translate(-32 -2)" opacity={ghostOpacity} data-ghost={id}>
                  <Flag faction={was} state={ghost} ghost />
                </g>
              )}
              {(visibleChips ? visibleChips.has(id)
                : (!geo.overview || k > 1 || r.controller || p.selection?.id === id)) && (() => {
                const text = `${label}（${factionLabel(r.controller, state)}）`;
                const w = visibleChips ? chipWidth(text) : 124;
                const [cdx, cdy] = visibleChips?.get(id) ?? [0, 0];
                const dy = 26 + cdy;
                return (
                  <g className="chip" transform={`translate(${cdx} ${dy}) scale(${visibleChips ? chipScale : 1})`}>
                    <rect x={-w / 2} y="-11" width={w} height="22" rx="3" />
                    <text textAnchor="middle" y="4">{text}</text>
                  </g>
                );
              })()}
              {r.occupier && (
                <g className="occupation">
                  <g transform="translate(-34 0)"><Flag faction={r.occupier} state={state} /></g>
                  <rect x="-50" y="42" width="100" height="8" fill="#f2ead9" stroke="#2a2119" />
                  <rect x="-50" y="42" width={(100 * progress) / CONSOLIDATION_MONTHS} height="8" fill={factionMeta(r.occupier, state).main} />
                  <g className="chip" transform="translate(0 62)">
                    <rect x="-66" y="-10" width="132" height="20" rx="3" />
                    <text textAnchor="middle" y="4">{factionLabel(r.occupier, state)}の占領 {progress}/{CONSOLIDATION_MONTHS}</text>
                  </g>
                </g>
              )}
              {p.onSelect && (
                <rect className="hit" x="-24" y="-22" width="48" height="60"
                  {...button(`${label}の詳細`, select)} />
              )}
            </g>
          );
        })}

        {infiltrations.map((i, n) => {
          const [x, y] = geo.sites[i.target_region].display;
          const rank = infiltrations.slice(0, n).filter((o) => o.target_region === i.target_region).length;
          return (
            <g key={`${i.actor}-${i.target_region}-${n}`} className="chip infiltration" transform={`translate(${x} ${y + 84 + rank * 22})`}>
              <rect x="-70" y="-10" width="140" height="20" rx="3" />
              <text textAnchor="middle" y="4">{factionLabel(i.actor, state)}の浸透 {i.progress}/100</text>
            </g>
          );
        })}

        {layers.persons && chips.map((c) => (
          <g key={c.id} transform={`translate(${c.x} ${c.y})${visibleChips ? ` scale(${chipScale})` : ''}`}
            className={`chip person${p.selection?.kind === 'person' && p.selection.id === c.id ? ' selected' : ''}`}
            {...(p.onSelect ? button(`${c.name}を見る`, () => p.onSelect!({ kind: 'person', id: c.id })) : {})}>
            <rect x="-10" y="-9" width={c.name.length * 12 + 26} height="18" rx="9" />
            <CrestMark faction={c.fid} size={14} />
            <text x="11" y="4">{c.name}</text>
          </g>
        ))}
      </g>
    </svg>
  );
}
