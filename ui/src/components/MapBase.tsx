/**
 * 地図の下地。勢力圏や関係線が層の間に挟まるので、
 * 1つにまとめず 地形 → 街道 → 地点 に分けている。
 */
import { useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import { OKEHAZAMA_GEO, type GeoSet } from '../data/geography';
import type { View } from './StrategicMap';

/** ドラッグで移動、ホイールで拡大。unit は viewBox 1 あたりの画面 px。 */
export function usePanZoom(view: View, width: number, height: number, onView?: (v: View) => void) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [unit, setUnit] = useState(0.8);
  const drag = useRef<{ x: number; y: number; view: View; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const el = svgRef.current!;
    const observer = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (r.width && r.height) setUnit(Math.min(r.width / width, r.height / height));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [width, height]);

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
export function MapTerrain({ clipId, geo = OKEHAZAMA_GEO }: { clipId: string; geo?: GeoSet }) {
  return (
    <g aria-hidden="true">
      <path d={geo.land} className="land" fillRule="evenodd" />
      <g clipPath={`url(#${clipId})`}>
        {geo.plains.map((m) => <ellipse key={m.name} className="plain" cx={m.at[0]} cy={m.at[1]} rx={m.rx} ry={m.ry} />)}
        {geo.terrainPaths && (
          <g className="terrain-paths">
            <path className="hills" d={geo.terrainPaths.hills} fillRule="evenodd" />
            {geo.terrainPaths.ridges.map((r) => <path key={r.name} className="ridge" d={r.d}><title>{r.name}</title></path>)}
          </g>
        )}
        {geo.mountains.filter((m) => 'at' in m).map((m) => (
          <g key={m.name}>
            <ellipse className="hills" cx={m.at[0]} cy={m.at[1]} rx={m.rx} ry={m.ry} />
            {[-0.55, -0.2, 0.15, 0.5].flatMap((fx, i) => [-0.4, 0.3].map((fy) => (
              <path key={`${fx}${fy}`} className="ridge" d={`M${m.at[0] + fx * m.rx} ${m.at[1] + fy * m.ry + (i % 2) * 8}l11-15l11 15`} />
            )))}
          </g>
        ))}
      </g>
      <g className={geo.terrainPaths ? "terrain-rivers" : undefined} clipPath={geo.terrainPaths ? `url(#${clipId})` : undefined}>
        {geo.rivers.map((r) => <path key={r.id ?? r.name} className="river" d={r.d}><title>{r.name}</title></path>)}
      </g>
      {geo.provinces.map((v) => <text key={v.name} className="province" x={v.at[0]} y={v.at[1]}>{v.name}</text>)}
    </g>
  );
}

/** <g> で包まない。作戦の矢印は同じ <g> の兄弟に置く。 */
export function MapRoads({ geo = OKEHAZAMA_GEO }: { geo?: GeoSet }) {
  return <>{geo.roads.map((r) => <path key={r.name} className="road" d={r.d}><title>{r.name}</title></path>)}</>;
}

export function MapPlaces({ geo = OKEHAZAMA_GEO }: { geo?: GeoSet }) {
  const box = geo.offmapBox;
  return (
    <g aria-hidden="true">
      {geo.places.map((s) => (
        <g key={s.id} transform={`translate(${s.display[0]} ${s.display[1]})`} className="place">
          {s.marker && (s.marker[0] !== s.display[0] || s.marker[1] !== s.display[1]) && <line className="site-leader" x1={s.marker[0] - s.display[0]} y1={s.marker[1] - s.display[1]} x2="0" y2="0" />}
          <circle r="3" cx={s.marker && s.marker[0] - s.display[0]} cy={s.marker && s.marker[1] - s.display[1]} />
          <text x={s.label === 'left' ? -7 : 7} y={geo.lowLabels.includes(s.id) ? 14 : 4} textAnchor={s.label === 'left' ? 'end' : 'start'}>{s.name}</text>
        </g>
      ))}
      {geo.edgeNotes.map((n) => (
        <g key={n.text} transform={`translate(${n.at[0]} ${n.at[1]})`} className="place">
          <path d="M-6 4L0-8L6 4Z" /><text x="10" y="2">{n.text}</text>
        </g>
      ))}
      {box && (
        <g transform={`translate(${box.x} ${box.y})`} className="offmap">
          <rect width={box.w} height={box.h} rx="4" />
          <text x={box.w / 2} y="22">{box.title}</text>
          <path d={box.path} />
          {box.labels.map((l) => <text key={l.text} x={l.x} y={l.y}>{l.text}</text>)}
        </g>
      )}
    </g>
  );
}
