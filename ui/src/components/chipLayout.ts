/** 全国俯瞰の名札（人物と地域）を、互いに重ならない位置に置く（Issue #311）。座標は地図の単位。 */
export type Offset = readonly [number, number];
export interface Box { x: number; y: number; hw: number; hh: number }

/**
 * ずらし先の候補（名札の拡大率を掛ける前の値）。元の位置に近い順。
 * 横に長い名札は縦にずらすほうが離れずに済むので、横の移動を少し重く数える。
 */
const offsets = (stepX: number, stepY: number, radius: number): Offset[] => {
  const list: Offset[] = [];
  for (let i = -Math.floor(radius / stepX); i <= radius / stepX; i++) {
    for (let j = -Math.floor(radius / stepY); j <= radius / stepY; j++) {
      if (Math.hypot(i * stepX, j * stepY) <= radius) list.push([i * stepX, j * stepY]);
    }
  }
  const cost = ([x, y]: Offset) => x * x * 1.3 + y * y;
  return list.sort((a, b) => cost(a) - cost(b) || b[1] - a[1] || a[0] - b[0]);
};
export const REGION_OFFSETS = offsets(17, 13, 80);
/** 支配者のいない地域の名札は、遠くへは動かさない（置けなければ隠す）。 */
export const NEAR_REGION_OFFSETS = offsets(17, 13, 52);
export const PERSON_OFFSETS = offsets(16, 11, 100);

/** 点から名札の縁までの距離。大きく離れた名札には線を引く。 */
export const gapTo = (box: Box, x: number, y: number) =>
  Math.hypot(Math.max(0, Math.abs(box.x - x) - box.hw), Math.max(0, Math.abs(box.y - y) - box.hh));

const overlapArea = (a: Box, b: Box) => {
  const ox = a.hw + b.hw - Math.abs(a.x - b.x);
  const oy = a.hh + b.hh - Math.abs(a.y - b.y);
  return ox > 0 && oy > 0 ? ox * oy : 0;
};

/**
 * base を offsets の順にずらし、置いた名札のどれにも重ならない最初の位置を返す。
 * 空きが無ければ重なりの面積が最も小さい位置を返し、free は false。地図の外へはみ出す位置は使わない。
 */
export function placeBox(
  base: Box, offsets: readonly Offset[], scale: number, placed: readonly Box[], bounds: { width: number; height: number },
): { offset: Offset; box: Box; free: boolean } {
  let best: { offset: Offset; box: Box; score: number } | null = null;
  for (const [dx, dy] of offsets) {
    const offset: Offset = [dx * scale, dy * scale];
    const box = { ...base, x: base.x + offset[0], y: base.y + offset[1] };
    const inside = box.x - box.hw >= 0 && box.x + box.hw <= bounds.width
      && box.y - box.hh >= 0 && box.y + box.hh <= bounds.height;
    if (!inside && (dx || dy)) continue;
    const score = placed.reduce((sum, other) => sum + overlapArea(box, other), 0);
    if (!score) return { offset, box, free: true };
    if (!best || score < best.score) best = { offset, box, score };
  }
  return { offset: best!.offset, box: best!.box, free: false };
}
