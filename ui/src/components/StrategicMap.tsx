import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from 'react';
import {
  CASTLES, CLUSTER_IDS, CLUSTER_RECT, EVENT_GEO, FACTION_ANCHOR, FORT_TERRITORY_RADIUS, GUJO_EDGE, LAND,
  MAP_H, MAP_W, MOUNTAINS, PLACES, PLAINS, PROVINCES, RIVERS, ROADS, SITES, sitePoint, TERRITORIES,
  type Point, type Site,
} from '../data/geography';
import { FACTIONS, factionName, kindLabel, regionName } from '../data/metadata';
import { eventResults } from '../engine/timeline';
import type { SimState, SimulationRun, TimelineStep } from '../engine/types';
import { CrestMark } from './Crest';

export type LayerKey = 'territory' | 'ghost' | 'roads' | 'castles' | 'persons' | 'pins';
export type Layers = Record<LayerKey, boolean>;
export const ALL_LAYERS: Layers = { territory: true, ghost: true, roads: true, castles: true, persons: true, pins: true };
export const GHOST_LEVELS = { 濃い: 1, 標準: 0.75, 薄い: 0.4, オフ: 0 } as const;
export type GhostLevel = keyof typeof GHOST_LEVELS;
export interface View { cx: number; cy: number; k: number }
export const FULL_VIEW: View = { cx: MAP_W / 2, cy: MAP_H / 2, k: 1 };

export type Selection =
  | { kind: 'region' | 'person' | 'faction' | 'event'; id: string }
  | null;

interface Props {
  run: SimulationRun;
  step: TimelineStep;
  state: SimState;
  ghost: SimState;
  ghostLevel: GhostLevel;
  diffOnly: boolean;
  layers: Layers;
  view: View;
  onView?: (v: View) => void;
  selection?: Selection;
  onSelect?: (s: Selection) => void;
  onRelation?: (between: string[], kind: string) => void;
  litEvents?: string[];
  mobile?: boolean;
  onOpenInset?: () => void;
}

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

function isDisputed(state: SimState, region: string) {
  const owner = state.regions[region].controller;
  const surround = ['marune', 'washizu', 'otaka', 'narumi'].includes(region) ? state.regions.owari.controller : null;
  return !!surround && surround !== owner
    && state.relations.some((r) => r.kind === 'war' && r.between.includes(owner) && r.between.includes(surround));
}

function Castle({ site }: { site: Site }) {
  if (site.kind === 'toride') {
    return <path className="keep" d="M-9 9L-6-5H6L9 9ZM-9-5H9L0-13Z" />;
  }
  if (site.kind === 'area') return <circle className="keep" r="7" />;
  const big = site.kind === 'honjo' ? 1.25 : 1;
  return <path className="keep" transform={`scale(${big})`} d="M-12 9V1H-8V-5H-11L0-14L11-5H8V1H12V9ZM-3 9V3H3V9Z" />;
}

function Flag({ faction, ghost = false }: { faction: string; ghost?: boolean }) {
  const meta = FACTIONS[faction];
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

export function StrategicMap(p: Props) {
  const { run, step, state, ghost, view, layers } = p;
  const uid = useId().replace(/:/g, '');
  const svgRef = useRef<SVGSVGElement>(null);
  const [unit, setUnit] = useState(0.8);
  const drag = useRef<{ x: number; y: number; view: View; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const el = svgRef.current!;
    const observer = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (r.width && r.height) setUnit(Math.min(r.width / MAP_W, r.height / MAP_H));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const { cx, cy, k } = view;
  const hit = p.mobile ? 44 / (unit * k) : Math.min(36 / (unit * k), 50);
  const clusterOnly = !!p.mobile && k < 2;
  const ghostOpacity = layers.ghost ? GHOST_LEVELS[p.ghostLevel] : 0;
  const select = (s: Selection) => !drag.current?.moved && p.onSelect?.(s);
  const dim = (same: boolean) => (p.diffOnly && same ? 0.3 : 1);

  const onPointerDown = (e: PointerEvent) => {
    drag.current = { x: e.clientX, y: e.clientY, view, moved: false };
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || !e.buttons || !p.onView) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 6) return;
    d.moved = true;
    setDragging(true);
    p.onView({ k: d.view.k, cx: d.view.cx - dx / (unit * d.view.k), cy: d.view.cy - dy / (unit * d.view.k) });
  };
  const endDrag = () => setDragging(false);
  const onWheel = (e: WheelEvent) => {
    p.onView?.({ cx, cy, k: Math.max(0.85, Math.min(2.6, k * (e.deltaY < 0 ? 1.12 : 0.89))) });
  };

  const guarded = new Set(run.config.interventions
    .filter((iv) => iv.tool === 'support' && iv.monthPos <= step.monthPos)
    .map((iv) => iv.target));
  const results = eventResults(run);
  const passed = Object.values(results).filter((r) => r.stepIndex <= step.stepIndex);
  const currentEvent = step.entry?.kind === 'event' ? step.entry : undefined;
  const recentChanges = run.steps
    .slice(0, step.stepIndex + 1)
    .filter((s) => step.monthPos - s.monthPos <= 2)
    .flatMap((s) => s.regionChanges);
  const lostRelations = ghost.relations.filter((g) => !state.relations.some((r) => sameRelation(r, g)));
  // この世界で起きなかった当月の史実進軍
  const ghostMarches = passed
    .filter((r) => r.outcome !== 'fired' && r.monthIndex === step.monthIndex)
    .flatMap((r) => EVENT_GEO[r.eventId]?.marches ?? []);
  const pinCount: Record<string, number> = {};

  const relationLine = (r: { between: string[]; kind: string }, ghostLine: boolean, i: number) => {
    const [a, b] = r.between.map((f) => FACTION_ANCHOR[f]);
    if (!a || !b) return null;
    const label = `${r.between.map(factionName).join('・')}: ${ghostLine ? '史実の' : ''}${kindLabel(r.kind)}`;
    const open = () => p.onRelation?.(r.between, r.kind);
    return (
      <g key={`${ghostLine}-${r.between.join()}-${r.kind}-${i}`}
        className={`relation ${ghostLine ? 'lost' : r.kind}`} role="button" tabIndex={0} aria-label={label}
        onClick={open} onKeyDown={activate(open)}>
        <title>{label}</title>
        <path className="relation-hit" d={arrow(a, b)} />
        <path d={arrow(a, b)} markerEnd={r.kind === 'subordinate' && !ghostLine ? `url(#${uid}-sub)` : undefined} />
      </g>
    );
  };

  return (
    <svg ref={svgRef} className={dragging ? 'map dragging' : 'map'} viewBox={`0 0 ${MAP_W} ${MAP_H}`} role="group"
      aria-label="尾張・美濃・三河の戦略地図" onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={endDrag} onPointerCancel={endDrag} onPointerLeave={endDrag}
      onWheel={onWheel} onKeyDownCapture={() => { drag.current = null; }}>
      <defs>
        <pattern id={`${uid}-ghost`} width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line y2="10" stroke="#d4af37" strokeWidth="3" />
        </pattern>
        <pattern id={`${uid}-war`} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
          <line y2="8" stroke="#c93b2b" strokeWidth="3" />
        </pattern>
        <marker id={`${uid}-march`} viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto">
          <path d="M0 0L10 5L0 10Z" fill="context-stroke" />
        </marker>
        <marker id={`${uid}-sub`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="9" markerHeight="9" orient="auto">
          <path d="M0 0L10 5L0 10" fill="none" stroke="#3b3128" strokeWidth="2" />
        </marker>
        <clipPath id={`${uid}-land`}><path d={LAND} /></clipPath>
      </defs>
      <g className="camera" style={{ transform: `translate(${MAP_W / 2 - cx * k}px, ${MAP_H / 2 - cy * k}px) scale(${k})` }}>
        <g aria-hidden="true">
          <rect x="-500" y="-400" width="2000" height="1520" className="sea" />
          <path d={LAND} className="land" />
          <g clipPath={`url(#${uid}-land)`}>
            {PLAINS.map((m) => <ellipse key={m.name} className="plain" cx={m.at[0]} cy={m.at[1]} rx={m.rx} ry={m.ry} />)}
            {MOUNTAINS.map((m) => (
              <g key={m.name}>
                <ellipse className="hills" cx={m.at[0]} cy={m.at[1]} rx={m.rx} ry={m.ry} />
                {[-0.55, -0.2, 0.15, 0.5].flatMap((fx, i) => [-0.4, 0.3].map((fy) => (
                  <path key={`${fx}${fy}`} className="ridge" d={`M${m.at[0] + fx * m.rx} ${m.at[1] + fy * m.ry + (i % 2) * 8}l11-15l11 15`} />
                )))}
              </g>
            ))}
          </g>
          {RIVERS.map((r) => <path key={r.name} className="river" d={r.d}><title>{r.name}</title></path>)}
          {PROVINCES.map((v) => <text key={v.name} className="province" x={v.at[0]} y={v.at[1]}>{v.name}</text>)}
        </g>

        {layers.territory && (
          <g aria-hidden="true">
            {Object.entries(state.regions).map(([id, region]) => {
              const fill = FACTIONS[region.controller].main;
              // 織田と和睦した松平は金縁にする
              const allied = region.controller === 'matsudaira'
                && state.relations.some((r) => r.kind === 'peace' && r.between.includes('oda') && r.between.includes('matsudaira'));
              const edge = allied ? '#d4af37' : FACTIONS[region.controller].accent;
              const opacity = dim(ghost.regions[id].controller === region.controller);
              const radius = FORT_TERRITORY_RADIUS[id];
              const changed = step.regionChanges.some((c) => c.region === id);
              const at = SITES[id].display;
              if (id === 'suruga') return null;
              const shape = (extra: Record<string, string | number>) => radius
                ? <circle cx={at[0]} cy={at[1]} r={radius} {...extra} />
                : <path d={TERRITORIES[id]} {...extra} />;
              return (
                <g key={id} opacity={opacity} clipPath={`url(#${uid}-land)`}>
                  <g key={region.controller} className={changed ? 'repaint' : undefined} style={{ transformOrigin: `${at[0]}px ${at[1]}px` }}>
                    {shape({ fill, fillOpacity: 0.34, stroke: edge, strokeWidth: 3, strokeOpacity: 0.85 })}
                  </g>
                  {isDisputed(state, id) && shape({ fill: `url(#${uid}-war)`, opacity: 0.5 })}
                </g>
              );
            })}
          </g>
        )}

        {ghostOpacity > 0 && (
          <g opacity={ghostOpacity} aria-hidden="true" className="ghost-layer">
            {Object.entries(state.regions)
              .filter(([id, r]) => id !== 'suruga' && ghost.regions[id].controller !== r.controller)
              .map(([id]) => {
                const radius = FORT_TERRITORY_RADIUS[id];
                const at = SITES[id].display;
                return radius
                  ? <circle key={id} className="ghost-area" cx={at[0]} cy={at[1]} r={radius + 6} fill={`url(#${uid}-ghost)`} />
                  : <path key={id} className="ghost-area" d={TERRITORIES[id]} fill={`url(#${uid}-ghost)`} />;
              })}
            {ghostMarches.map((m, i) => (
              <path key={i} className="march ghost-march" d={arrow(sitePoint(m.from), sitePoint(m.to))} markerEnd={`url(#${uid}-march)`} />
            ))}
          </g>
        )}

        {layers.roads && (
          <g aria-hidden="true">
            {ROADS.map((r) => <path key={r.name} className="road" d={r.d}><title>{r.name}</title></path>)}
            {currentEvent && currentEvent.outcome !== 'vanished' && currentEvent.outcome !== 'reversed' &&
              EVENT_GEO[currentEvent.event_id!]?.marches.map((m, i) => (
                <path key={`${currentEvent.event_id}-${i}`} className="march live" stroke={FACTIONS[m.faction].main}
                  d={arrow(sitePoint(m.from), sitePoint(m.to))} markerEnd={`url(#${uid}-march)`} />
              ))}
          </g>
        )}

        {layers.castles && <g>{state.relations.map((r, i) => relationLine(r, false, i))}</g>}
        {ghostOpacity > 0 && <g opacity={ghostOpacity}>{lostRelations.map((r, i) => relationLine(r, true, i))}</g>}

        <g aria-hidden="true">
          {PLACES.map((s) => (
            <g key={s.id} transform={`translate(${s.display[0]} ${s.display[1]})`} className="place">
              <circle r="3" />
              <text x={s.label === 'left' ? -7 : 7} y={s.id === 'okehazama' ? 14 : 4} textAnchor={s.label === 'left' ? 'end' : 'start'}>{s.name}</text>
            </g>
          ))}
          <g transform={`translate(${GUJO_EDGE[0]} ${GUJO_EDGE[1]})`} className="place">
            <path d="M-6 4L0-8L6 4Z" /><text x="10" y="2">郡上八幡 地図範囲外（北）</text>
          </g>
          <g transform="translate(878 300)" className="offmap">
            <rect width="122" height="200" rx="4" />
            <text x="61" y="22">駿河（地図外）</text>
            <path d="M10 158C30 140 44 168 62 150S98 140 112 128" />
            <text x="30" y="178">三河</text><text x="76" y="178">遠江 →</text>
          </g>
        </g>

        {layers.castles && CASTLES.map((s) => {
          const region = state.regions[s.id];
          const [x, y] = s.display;
          const changed = step.regionChanges.some((c) => c.region === s.id);
          const differs = ghost.regions[s.id].controller !== region.controller;
          const selected = p.selection?.kind === 'region' && p.selection.id === s.id;
          const inCluster = CLUSTER_IDS.includes(s.id);
          const pick = () => select({ kind: 'region', id: s.id });
          const [lx, ly, anchor] = ({
            top: [-10, -18, 'end'], bottom: [0, 25, 'middle'], left: [-16, 5, 'end'], right: [16, 12, 'start'],
          } as const)[s.label];
          return (
            <g key={s.id} transform={`translate(${x} ${y})`} className={`castle${selected ? ' selected' : ''}`}
              opacity={dim(!differs)} data-region={s.id}>
              {changed && <g className="smoke" aria-hidden="true"><circle cx="-8" cy="-16" r="8" /><circle cx="2" cy="-26" r="11" /><circle cx="-4" cy="-40" r="9" /></g>}
              {changed && <circle className="ripple" r="14" stroke={FACTIONS[region.controller].main} />}
              {selected && <circle className="select-ring" r="22" />}
              <Castle site={s} />
              <g transform="translate(8 -2)" key={region.controller} className={changed ? 'flag-raise' : undefined}>
                <Flag faction={region.controller} />
              </g>
              {differs && ghostOpacity > 0 && (
                <g transform="translate(-26 -2)" opacity={ghostOpacity} data-ghost={s.id}>
                  <Flag faction={ghost.regions[s.id].controller} ghost />
                </g>
              )}
              <text className="castle-name" x={lx} y={ly} textAnchor={anchor}>{s.name}</text>
              {!(clusterOnly && inCluster) && (
                <rect className="hit" x={-hit / 2} y={-hit / 2} width={hit} height={hit} role="button" tabIndex={0}
                  aria-label={`${regionName(s.id)}（${factionName(region.controller)}支配）`}
                  onClick={pick} onKeyDown={activate(pick)}
                  onDoubleClick={() => p.onView?.({ cx: x, cy: y, k: 1.85 })} />
              )}
            </g>
          );
        })}
        {clusterOnly && p.onOpenInset && (
          <rect className="hit cluster-hit" x={CLUSTER_RECT.x} y={CLUSTER_RECT.y} width={CLUSTER_RECT.w} height={CLUSTER_RECT.h}
            role="button" tabIndex={0} aria-label="尾張南部・桶狭間の戦域を拡大" onClick={p.onOpenInset} onKeyDown={activate(p.onOpenInset)} />
        )}

        {layers.persons && Object.entries(state.factions).filter(([, f]) => f.exists).map(([fid, f]) => {
          const [ax, ay] = FACTION_ANCHOR[fid];
          const members = Object.entries(state.persons).filter(([id, m]) => m.faction === fid && m.alive
            && (id === f.head || k >= 1.5 || guarded.has(id) || (p.selection?.kind === 'person' && p.selection.id === id)));
          return members.map(([id, m], i) => {
            const pick = () => select({ kind: 'person', id });
            const selected = p.selection?.kind === 'person' && p.selection.id === id;
            const y = ay + (fid === 'imagawa' ? 40 : 34) + i * 20;
            return (
              <g key={id} transform={`translate(${ax - 30} ${y})`} className={`chip${selected ? ' selected' : ''}${guarded.has(id) ? ' guarded' : ''}`}
                role="button" tabIndex={0} aria-label={`${m.name}を見る`} onClick={pick} onKeyDown={activate(pick)}>
                <rect x="-10" y="-9" width={m.name.length * 12 + 26} height="18" rx="9" />
                <CrestMark faction={fid} size={14} />
                <text x="11" y="4">{m.name}</text>
              </g>
            );
          });
        })}

        {layers.pins && (
          <g>
            {recentChanges.map((c, i) => c.region !== 'suruga' && (
              <circle key={i} className="afterimage" cx={SITES[c.region].display[0]} cy={SITES[c.region].display[1]} r="27"
                stroke={FACTIONS[c.from].main} />
            ))}
            {run.steps.slice(0, step.stepIndex + 1).filter((s) => s.entry?.kind === 'generic' && step.monthPos - s.monthPos <= 3).map((s) => {
              const e = s.entry!;
              const at: Point = e.region ? SITES[e.region].display : (() => {
                const pts = (e.actors ?? []).map((a) => FACTION_ANCHOR[a]);
                return [pts.reduce((n, q) => n + q[0], 0) / pts.length, pts.reduce((n, q) => n + q[1], 0) / pts.length] as Point;
              })();
              return (
                <g key={s.stepIndex} transform={`translate(${at[0] - 22} ${at[1] - 22})`} className="pin generic">
                  <title>生成: {e.title}</title><path d="M0-9L9 0L0 9L-9 0Z" />
                </g>
              );
            })}
            {passed.filter((r) => step.monthIndex - r.monthIndex <= 3).map((r) => {
              const place = EVENT_GEO[r.eventId]?.at;
              if (!place) return null;
              const n = (pinCount[place] = (pinCount[place] ?? 0) + 1) - 1;
              const [x, y] = sitePoint(place);
              const pick = () => select({ kind: 'event', id: r.eventId });
              return (
                <g key={r.eventId} transform={`translate(${x + n * 15 - 4} ${y + (place === 'gujo' ? 24 : -44)})`}
                  className={`pin ${r.outcome}`} role="button" tabIndex={0} aria-label={`出来事: ${r.entry.title}`}
                  onClick={pick} onKeyDown={activate(pick)}>
                  <title>{r.entry.title}</title>
                  <circle r="7" />
                  {r.outcome === 'fallback' && <circle r="11" className="outer" />}
                  {r.outcome === 'vanished' && <path d="M-9-9L9 9M9-9L-9 9" />}
                </g>
              );
            })}
            {p.litEvents?.map((id) => {
              const place = EVENT_GEO[id]?.at;
              if (!place) return null;
              const [x, y] = sitePoint(place);
              return <circle key={id} className="lit" cx={x} cy={y} r="30" data-lit={id} />;
            })}
          </g>
        )}
      </g>
    </svg>
  );
}
