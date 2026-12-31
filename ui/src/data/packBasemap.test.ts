import { describe, expect, it } from 'vitest';
import { basemapModule, chubuShapesModule } from '../../scripts/pack-basemap.ts';
import map from './generated/national-basemap.json';
import chubuShapes from './generated/chubu-shapes.json';

async function roundTrip(source: typeof map) {
  const code = basemapModule(source);
  const result = await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  expect([result.land, result.hills, result.rivers]).toEqual([source.land, source.hills, source.rivers]);
  return result.default;
}

async function roundTripChubu(source: Record<string, string>) {
  const code = chubuShapesModule(source);
  const result = await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  return result.default;
}

describe('配布時の全国地形図の圧縮', () => {
  it('全国の海岸線・起伏・全河川を小数表記、空白、並び順まで同じに復元する', async () => {
    expect(JSON.stringify(await roundTrip(map))).toBe(JSON.stringify(map));
    expect(basemapModule(structuredClone(map))).toBe(basemapModule(map));
  });
  it('大きな座標値（varint 境界超え）や負数・0 を含む M/l/z パスも壊さない', async () => {
    const input = {
      land: 'M1977.7 -1500.5l0 .1-.1 4.1-4.1 31.3-31.4 450.2-999.9z',
      hills: 'M0 0l0 0z',
      rivers: [{ id: 'r1', name: '川', d: 'M12.3 45.6l-1000.4 2000.8' }],
    };
    expect(JSON.stringify(await roundTrip(input))).toBe(JSON.stringify(input));
  });
  it('新しい命令、符号に使えそうな文字、数値に見える河川名も壊さない', async () => {
    const input = { land: 'M0 0 Q12.25 -2.00 3 4T9 4Z', hills: '', rivers: [
      { id: '123', name: '123![]', d: 'M.1.2 L80 20A1 2 0 0 0 0 1z' },
    ] };
    expect(await roundTrip(input)).toEqual(input);
    expect(await roundTrip({ land: '', hills: '', rivers: [] })).toEqual({ land: '', hills: '', rivers: [] });
  });
  it('中部形状（chubu-shapes）を小数表記・負数前の空白・キー順まで同じに復元する', async () => {
    expect(JSON.stringify(await roundTripChubu(chubuShapes))).toBe(JSON.stringify(chubuShapes));
    expect(chubuShapesModule(structuredClone(chubuShapes))).toBe(chubuShapesModule(chubuShapes));
    const custom = { a: 'M0.0 -61.2L792.0 -61.2L-1200.5 2345.0Z', b: 'M1 2 Q3 4 5 6Z' };
    expect(JSON.stringify(await roundTripChubu(custom))).toBe(JSON.stringify(custom));
  });
});
