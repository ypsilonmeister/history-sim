/**
 * 地図の下地。台本型と発生型で共有する。勢力圏や関係線が層の間に挟まるので、
 * 1つにまとめず 地形 → 街道 → 地点 に分けている。
 */
import { useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import { GUJO_EDGE, LAND, MAP_H, MAP_W, MOUNTAINS, PLACES, PLAINS, PROVINCES, RIVERS, ROADS } from '../data/geography';
import type { View } from './StrategicMap';

/** ドラッグで移動、ホイールで拡大。unit は viewBox 1 あたりの画面 px。 */
export function usePanZoom(view: View, onView?: (v: View) => void) {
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

  const endDrag = () => setDragging(false);
  const handlers = {
    onPointerDown: (e: PointerEvent) => {
      drag.current = { x: e.clientX, y: e.clientY, view, moved: false };
    },
    onPointerMove: (e: PointerEvent) => {
      const d = drag.current;
      if (!d || !e.buttons || !onView) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 6) return;
      d.moved = true;
      setDragging(true);
      onView({ k: d.view.k, cx: d.view.cx - dx / (unit * d.view.k), cy: d.view.cy - dy / (unit * d.view.k) });
    },
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onPointerLeave: endDrag,
    onWheel: (e: WheelEvent) => {
      onView?.({ cx: view.cx, cy: view.cy, k: Math.max(0.85, Math.min(2.6, view.k * (e.deltaY < 0 ? 1.12 : 0.89))) });
    },
    onKeyDownCapture: () => { drag.current = null; },
  };
  /** ドラッグの終わりのクリックは選択にしない。 */
  const moved = () => !!drag.current?.moved;
  return { svgRef, unit, dragging, moved, handlers };
}

/** clipId は呼び出し側の <defs> に置いた陸の clipPath。 */
export function MapTerrain({ clipId }: { clipId: string }) {
  return (
    <g aria-hidden="true">
      <rect x="-500" y="-400" width="2000" height="1520" className="sea" />
      <path d={LAND} className="land" />
      <g clipPath={`url(#${clipId})`}>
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
  );
}

/** <g> で包まない。台本型は進軍矢印を同じ <g> の兄弟に置く。 */
export function MapRoads() {
  return <>{ROADS.map((r) => <path key={r.name} className="road" d={r.d}><title>{r.name}</title></path>)}</>;
}

export function MapPlaces() {
  return (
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
  );
}
