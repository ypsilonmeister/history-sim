import { describe, expect, it } from 'vitest';
import { basemapModule } from '../../scripts/pack-basemap.ts';
import map from './generated/national-basemap.json';

async function roundTrip(source: typeof map) {
  const code = basemapModule(source);
  const result = await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  expect([result.land, result.hills, result.rivers]).toEqual([source.land, source.hills, source.rivers]);
  return result.default;
}

describe('配布時の全国地形図の圧縮', () => {
  it('全国の海岸線・起伏・全河川を小数表記、空白、並び順まで同じに復元する', async () => {
    expect(JSON.stringify(await roundTrip(map))).toBe(JSON.stringify(map));
    expect(basemapModule(structuredClone(map))).toBe(basemapModule(map));
  });
  it('新しい命令、符号に使えそうな文字、数値に見える河川名も壊さない', async () => {
    const input = { land: 'M0 0 Q12.25 -2.00 3 4T9 4Z', hills: '', rivers: [
      { id: '123', name: '123![]', d: 'M.1.2 L80 20A1 2 0 0 0 0 1z' },
    ] };
    expect(await roundTrip(input)).toEqual(input);
    expect(await roundTrip({ land: '', hills: '', rivers: [] })).toEqual({ land: '', hills: '', rivers: [] });
  });
});
