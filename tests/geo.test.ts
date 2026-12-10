import { describe, expect, test } from 'vitest';
import { columnPolygon, isNightBlock, boundsOf } from '../src/geo';

describe('地図の形', () => {
  test('危険度の柱は、中心のまわりの閉じた多角形（はじめと終わりが同じ点）', () => {
    const ring = columnPolygon([127.68, 26.21], 100, 8);
    expect(ring).toHaveLength(9);
    expect(ring[0]).toEqual(ring[8]);
  });

  test('柱の角は、中心から指定したメートルの距離にある', () => {
    const ring = columnPolygon([127.68, 26.21], 100, 6);
    for (const [x, y] of ring) {
      const dx = (x - 127.68) * 111320 * Math.cos((26.21 * Math.PI) / 180);
      const dy = (y - 26.21) * 110574;
      expect(Math.hypot(dx, dy)).toBeCloseTo(100, 0);
    }
  });

  test('夜と深夜の時間帯は夜の地図にする', () => {
    expect([0, 1, 2, 3].map(isNightBlock)).toEqual([true, false, false, true]);
  });

  test('地域の範囲は、町丁目の点の最小と最大', () => {
    expect(boundsOf([[127.6, 26.1], [127.7, 26.3], [127.65, 26.2]])).toEqual([[127.6, 26.1], [127.7, 26.3]]);
  });
});
