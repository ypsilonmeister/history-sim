/**
 * 地図の下地。勢力圏や関係線が層の間に挟まるので、
 * 1つにまとめず 地形 → 街道 → 地点 に分けている。
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { OKEHAZAMA_GEO, type GeoSet, type Point } from '../data/geography';
import type { View } from './StrategicMap';
import { clampZoom, zoomAt } from './mapCamera';

function measure(points: Map<number, Point>) {
  const [a, b = a] = points.values();
  const center: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  return { center, distance: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])) };
}

export function usePanZoom(view: View, geo: GeoSet, onView?: (v: View) => void) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ unit: 0.8, svgHeight: 0 });
  const [dragging, setDragging] = useState(false);
  const moved = useRef(false);
  const current = useRef(view);
  const notify = useRef(onView);
  useLayoutEffect(() => { current.current = view; notify.current = onView; }, [view, onView]);

  useEffect(() => {
    const el = svgRef.current!;
    const observer = new ResizeObserver(() => {
      const { width, height } = el.getBoundingClientRect();
      if (width && height) setSize({ unit: Math.min(width / geo.width, height / geo.viewportHeight), svgHeight: height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [geo]);

  const enabled = !!onView;
  useLayoutEffect(() => {
    setDragging(false);
    if (!enabled) return;
    const el = svgRef.current!;
    // 初回の ResizeObserver 通知より早い入力でも、実際の SVG の縮尺を使う。
    const unit = () => el.getScreenCTM()!.a;
    const points = new Map<number, Point>();
    let start: ReturnType<typeof measure> & { view: View };
    let timer: number | undefined;
    const position = (e: MouseEvent): Point => {
      const r = el.getBoundingClientRect();
      return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2];
    };
    const apply = (next: View) => {
      current.current = next;
      setDragging(true);
      notify.current!(next);
    };
    const rebase = () => { start = { ...measure(points), view: current.current }; };
    const down = (e: PointerEvent) => {
      if (e.isPrimary) points.clear();
      if (points.size >= 2) return;
      moved.current = points.size === 1;
      points.set(e.pointerId, position(e));
      rebase();
    };
    const move = (e: PointerEvent) => {
      if (!points.has(e.pointerId) || !e.buttons) return;
      points.set(e.pointerId, position(e));
      const { center, distance } = measure(points);
      if (!moved.current && Math.hypot(center[0] - start.center[0], center[1] - start.center[1]) < 6) return;
      moved.current = true;
      const k = clampZoom(geo, start.view.k * distance / start.distance, unit());
      apply(zoomAt(start.view, k, start.center, center, unit()));
    };
    const end = (e: PointerEvent) => {
      if (!points.delete(e.pointerId)) return;
      if (points.size) rebase();
      else setDragging(false);
    };
    const wheel = (e: WheelEvent) => {
      if (!e.deltaY) return;
      e.preventDefault();
      const factor = e.ctrlKey ? Math.exp(-e.deltaY * 0.01) : e.deltaY < 0 ? 1.12 : 0.89;
      const cursor = position(e);
      apply(zoomAt(current.current, clampZoom(geo, current.current.k * factor, unit()), cursor, cursor, unit()));
      if (points.size) rebase();
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { if (!points.size) setDragging(false); }, 150);
    };
    const controller = new AbortController();
    const options = { signal: controller.signal };
    el.addEventListener('pointerdown', down, options);
    el.addEventListener('pointermove', move, options);
    for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) el.addEventListener(type, end, options);
    el.addEventListener('wheel', wheel, { ...options, passive: false });
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [enabled, geo]);

  return { svgRef, ...size, dragging, moved: () => moved.current };
}

/** clipId は呼び出し側の <defs> に置いた陸の clipPath。 */
export function MapTerrain({ clipId, geo = OKEHAZAMA_GEO, provinceOpacity }: {
  clipId: string; geo?: GeoSet; provinceOpacity?: number;
}) {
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
      {geo.provinces.map((v) => (
        <text key={v.name} className="province" x={v.at[0]} y={v.at[1]}
          style={provinceOpacity === undefined ? undefined : { opacity: provinceOpacity }}>{v.name}</text>
      ))}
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
