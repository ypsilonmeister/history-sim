import { eventView } from './mapCamera';
import { useId, type KeyboardEvent } from 'react';
import { OKEHAZAMA_GEO, sitePoint, type GeoSet, type Point, type Site } from '../data/geography';
import { FACTIONS } from '../data/metadata';
import { factionAnchor } from '../adapter/incidentView.ts';
import { NEAR_REGION_OFFSETS, PERSON_OFFSETS, REGION_OFFSETS, gapTo, placeBox, type Box } from './chipLayout.ts';
import { corpsOfCommander, IncidentConfig, type Incident, type State, type TheaterCorps } from '../engine/incident/index.ts';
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
  /** スマホ幅の画面。全国の俯瞰では、拡大するまで小勢力の名札を出さない。 */
  compact?: boolean;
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
  const localRadius = Math.max(20, 6 / Math.max(0.08, unit * k)); // 概ね直径12px以上、拡大時も城印を囲む。
  const isLocal = (id: string) => geo.localSiteIds?.has(id) === true;
  const territoryPath = (id: string) => {
    if (!isLocal(id)) return geo.shapes[id];
    const [x, y] = geo.sites[id].marker ?? geo.sites[id].display;
    const r = localRadius;
    return `M${x-r} ${y}a${r} ${r} 0 1 0 ${2*r} 0a${r} ${r} 0 1 0 ${-2*r} 0Z`;
  };

  const drawTerritory = (id: string) => {
    const r = state.regions[id];
    if (!geo.shapes[id] || !r?.controller) return null;
    const meta = factionMeta(r.controller, state), local = isLocal(id);
    return <path key={id} data-territory={id} data-local-site={local ? '' : undefined}
      d={territoryPath(id)} fillRule="evenodd" fill={meta.main} fillOpacity={local ? 1 : 0.5}
      stroke={local ? meta.accent : geo.borders ? undefined : meta.main}
      strokeOpacity={local ? 1 : 0.55} strokeWidth={local ? 1.6 : 1.2}
      vectorEffect={local ? 'non-scaling-stroke' : undefined}
      opacity={dim(ghost.regions[id]?.controller === r.controller)} />;
  };
  const drawGhostTerritory = (id: string) => geo.shapes[id] && state.regions[id] && ghost.regions[id]?.controller !== state.regions[id].controller
    ? <path key={id} className="ghost-area" d={territoryPath(id)} fillRule="evenodd" fill={`url(#${uid}-ghost)`}
        vectorEffect={isLocal(id) ? 'non-scaling-stroke' : undefined} /> : null;

  // 方面軍の受け持ち。勢力の色を濃くした内側の縁で囲む。局地拠点は面がないので、丸の外に輪を描く。
  const corpsAreas = layers.territory ? Object.values(state.theater_corps ?? {}).flatMap((c) => c.regions
    .filter((id) => geo.shapes[id]).map((id) => ({ id, color: factionMeta(c.faction, state).main }))) : [];

  // 縁の太さは画面上の px。縮尺で変えないと、スマホの俯瞰で小さい地域が塗りつぶされる。
  const corpsWidth = Math.min(12, Math.max(4, 10 * unit * k));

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
  // 全国の俯瞰では、地域と人物の名札をまとめて、重ならない位置へずらす（Issue #311）。
  // 領地を示す地域の名札を先に置いて拠点の近くに保ち、人物の名札はその後で空きへ置く。
  const bounds = { width: geo.width, height };
  // 狭い画面では、拡大するまで小勢力（領地が1つ以下の仮勢力）の名札を隠す。実行中に生まれた独立勢力は世界線の変化なので隠さない。
  // 選んだ地域・人物・勢力と、手入れで変化した地域の名札は隠さない。
  const hideMinor = !!p.compact && !!geo.overview && k < 1.4;
  const holdings: Record<string, number> = {};
  for (const r of Object.values(state.regions)) if (r.controller) holdings[r.controller] = (holdings[r.controller] ?? 0) + 1;
  const hidden = (faction: string) => hideMinor && (holdings[faction] ?? 0) <= 1
    && !(p.selection?.kind === 'faction' && p.selection.id === faction)
    && state.factions[faction]?.stub != null;
  // 城名は動かせないので、先に障害物として置く。
  const castleNames: Box[] = Object.values(geo.sites).filter((site) => site.showCastleName).map((site) => {
    const hw = chipWidth(site.name) / 2;
    return { x: site.display[0] + (site.label === 'left' ? -28 - hw : 28 + hw), y: site.display[1] - 16, hw, hh: 9 };
  });
  // 狭い画面では名札が相対的に大きいので、城の印も覆わないようにする。
  const castleIcons: Box[] = p.compact && geo.overview
    ? Object.values(geo.sites).map((site) => ({ x: site.display[0], y: site.display[1] - 2, hw: 12, hh: 11 })) : [];
  // 史料参照の制度拠点は、支配する地域や城とは別の点記号。印は局地の丸と同じく画面上で幅12pxを下回らず、名札より縮まない。
  const refs = layers.castles ? geo.institutionRefs ?? [] : [];
  const refScale = Math.max(chipScale, 6 / 7 / Math.max(0.08, unit * k));
  const refIcons: Box[] = refs.map(ref => ({ x: ref.at[0], y: ref.at[1], hw: 8 * refScale, hh: 8 * refScale }));
  const placed: Box[] = [...castleNames, ...castleIcons, ...refIcons];
  // 制度拠点の名札は、地域・人物の名札と同じ倍率で縮め、先に印のすぐそばへ置く。
  const referenceLabels = refs.map((ref) => {
    const [x, y] = ref.at;
    const width = chipWidth(ref.name);
    const base = { x, y: y - 8 * refScale - 13 * chipScale, hw: (width / 2 + 3) * chipScale, hh: 12.5 * chipScale };
    const { box } = placeBox(base, NEAR_REGION_OFFSETS, chipScale, placed, bounds);
    placed.push(box);
    const far = gapTo(box, x, y) > 8 * refScale + 18 * chipScale;
    return { ref, width, box, far };
  });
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
      .filter(([id, r]) => geo.sites[id] && priority(id, r) <= tier
        && !(r.controller && priority(id, r) > 1 && hidden(r.controller)))
      .sort((a, b) => priority(a[0], a[1]) - priority(b[0], b[1]) || (a[0] < b[0] ? -1 : 1));
    const visible = new Map<string, [number, number]>();
    for (const [id, r] of entries) {
      const [x, y] = geo.sites[id].display;
      const pri = priority(id, r);
      const base = { x, y: y + 26, hw: (chipWidth(chipText(id, r)) / 2 + 3) * chipScale, hh: 12.5 * chipScale };
      const { offset, box, free } = placeBox(base, pri <= 3 ? REGION_OFFSETS : NEAR_REGION_OFFSETS, chipScale, placed, bounds);
      // 空きが無い場合は、支配下の地域（優先度3）までを最も重なりの小さい位置に置く。
      // 名前が消えると、どの勢力の領地か分からなくなるため。それ以外は隠す。
      if (free || pri <= 3) {
        if (layers.castles) placed.push(box);
        visible.set(id, [offset[0], offset[1]]);
      }
    }
    return visible;
  })();
  // 当主と軍団長、選択中の人物。同じ代表点に重なる分は上へ積む。
  // 軍団長の名札は受け持ちの本拠に出す。狭い画面では、拡大するか、その家・地域・人物を選ぶまで隠す。
  const corpsPicked = (c: TheaterCorps) => p.selection?.id === c.faction || c.regions.includes(p.selection?.id ?? '');
  const stacked: Record<string, number> = {};
  const chips = Object.entries(state.factions).filter(([, f]) => f.exists).flatMap(([fid, f]) => {
    const anchor = factionAnchor(state, fid, geo);
    if (!anchor) return [];
    return Object.entries(state.persons).filter(([, m]) => m.faction === fid && m.alive).flatMap(([id, m]) => {
      const corps = corpsOfCommander(state, id);
      const site = corps && geo.sites[corps.hq];
      if (!((id === f.head && !hidden(fid)) || (p.selection?.kind === 'person' && p.selection.id === id)
        || (site && (!hideMinor || corpsPicked(corps))))) return [];
      const at = site ? site.display : anchor;
      const n = (stacked[at.join()] = (stacked[at.join()] ?? 0) + 1) - 1;
      return [{ id, fid, corps: !!site, name: `${site ? '方面軍 ' : ''}${m.name ?? id}`, x: at[0] - 30, y: at[1] - 46 - n * 20 }];
    });
  // 軍団長は当主の後に置き、当主の名札の位置を変えない
  }).sort((a, b) => +a.corps - +b.corps).map((c) => {
    if (!geo.overview) return { ...c, leader: null };
    const center = (c.name.length * 6 + 3) * chipScale;
    const base = { x: c.x + center, y: c.y, hw: (c.name.length * 6 + 14) * chipScale, hh: 10 * chipScale };
    const { box } = placeBox(base, PERSON_OFFSETS, chipScale, placed, bounds);
    placed.push(box);
    // 大きくずらした名札は、元の位置から線を引く
    const far = gapTo(box, base.x, base.y) > 18 * chipScale;
    const leader: [number, number, number, number] | null = far ? [base.x, base.y, box.x, box.y] : null;
    return { ...c, x: box.x - center, y: box.y, leader };
  });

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
        {corpsAreas.map(({ id }) => (
          <clipPath key={id} id={`${uid}-corps-${id}`}><path d={geo.shapes[id]} clipRule="evenodd" /></clipPath>
        ))}
      </defs>
      <rect width={geo.width} height={height} className="sea" />
      <g className="camera" style={{ transform: `translate(${geo.width / 2 - cx * k}px, ${height / 2 - cy * k}px) scale(${k})` }}>
        <MapTerrain clipId={`${uid}-land`} geo={geo}
          provinceOpacity={0.2 * Math.max(0, Math.min(1, 1.7 - k))} />

        {layers.territory && (
          <g aria-hidden="true" clipPath={`url(#${uid}-land)`}>
            {shapeOrder.filter(id => !isLocal(id)).map(drawTerritory)}
          </g>
        )}

        {layers.territory && geo.borders && (
          <g aria-hidden="true" clipPath={`url(#${uid}-land)`}>
            {geo.borders.map((b) => (
              <path key={`${b.a}~${b.b}`} data-border={`${b.a}~${b.b}`} className={`region-border ${b.kind}`} d={b.d} />
            ))}
          </g>
        )}
        {corpsAreas.length > 0 && (
          <g aria-hidden="true" clipPath={`url(#${uid}-land)`}>
            {corpsAreas.filter(({ id }) => !isLocal(id)).map(({ id, color }) => (
              <g key={id} clipPath={`url(#${uid}-corps-${id})`}>
                <path data-corps={id} className="corps-area" d={geo.shapes[id]} stroke={color} strokeWidth={corpsWidth} />
              </g>
            ))}
          </g>
        )}
        {/* 局地の丸は領域でなく点記号。小島や海岸でも陸の形に切り抜かない。 */}
        {layers.territory && geo.localSiteIds && <g aria-hidden="true" pointerEvents="none">
          {corpsAreas.filter(({ id }) => isLocal(id)).map(({ id, color }) => (
            <path key={id} data-corps={id} className="corps-area" d={territoryPath(id)} stroke={color} strokeWidth={corpsWidth} />
          ))}
          {shapeOrder.filter(isLocal).map(drawTerritory)}
        </g>}

        {ghostOpacity > 0 && (
          <g opacity={ghostOpacity} aria-hidden="true" className="ghost-layer">
            <g clipPath={geo.terrainPaths ? `url(#${uid}-land)` : undefined}>
              {shapeOrder.filter(id => !isLocal(id)).map(drawGhostTerritory)}
            </g>
            {geo.localSiteIds && <g pointerEvents="none">{shapeOrder.filter(isLocal).map(drawGhostTerritory)}</g>}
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
                  <>
                    {/* 大きくずらした名札は、どの拠点のものか線で示す */}
                    {gapTo({ x: cdx, y: dy, hw: (w / 2) * chipScale, hh: 11 * chipScale }, 0, 0) > 26 * chipScale && <line className="chip-leader" x1="0" y1="0" x2={cdx} y2={dy} />}
                    <g className="chip" transform={`translate(${cdx} ${dy}) scale(${visibleChips ? chipScale : 1})`}>
                      <rect x={-w / 2} y="-11" width={w} height="22" rx="3" />
                      <text textAnchor="middle" y="4">{text}</text>
                    </g>
                  </>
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

        {layers.persons && chips.map((c) => c.leader && (
          <line key={`leader-${c.id}`} className="chip-leader" x1={c.leader[0]} y1={c.leader[1]} x2={c.leader[2]} y2={c.leader[3]} />
        ))}

        {layers.persons && chips.map((c) => (
          <g key={c.id} transform={`translate(${c.x} ${c.y})${visibleChips ? ` scale(${chipScale})` : ''}`}
            className={`chip person${c.corps ? ' corps' : ''}${p.selection?.kind === 'person' && p.selection.id === c.id ? ' selected' : ''}`}
            {...(p.onSelect ? button(`${c.name}を見る`, () => p.onSelect!({ kind: 'person', id: c.id })) : {})}>
            <rect x="-10" y="-9" width={c.name.length * 12 + 26} height="18" rx="9" />
            <CrestMark faction={c.fid} size={14} />
            <text x="11" y="4">{c.name}</text>
          </g>
        ))}

        {referenceLabels.map(({ ref, width, box, far }) => (
          <g key={ref.id} className="institution-reference" data-institution-ref={ref.id}
            role="img" aria-label={`${ref.name}：${ref.description}`} pointerEvents="none">
            <title>{ref.name}：{ref.description}</title>
            {far && <line x1={ref.at[0]} y1={ref.at[1]} x2={box.x} y2={box.y} stroke="#554167" strokeWidth="1.5" />}
            <g transform={`translate(${ref.at[0]} ${ref.at[1]}) scale(${refScale})`}>
              <path d="M0-7L7 0L0 7L-7 0Z" fill="#fff6e7" stroke="#554167" strokeWidth="1.5" />
            </g>
            <g transform={`translate(${box.x} ${box.y}) scale(${chipScale})`}>
              <rect x={-width / 2} y="-11" width={width} height="22" rx="3" fill="#fff6e7" stroke="#554167" strokeWidth="1" />
              <text fontSize="11.5" fontWeight="600" textAnchor="middle" fill="#382847" y="4">{ref.name}</text>
            </g>
          </g>
        ))}
      </g>
    </svg>
  );
}
