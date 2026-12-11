/** 地図に描く形をつくる関数 */

export type LngLat = [number, number];

/** 中心のまわりに、半径 radiusM メートルの n 角形（閉じた輪）をつくる */
export function columnPolygon(center: LngLat, radiusM: number, n = 8): LngLat[] {
  const [lng, lat] = center;
  const dLat = radiusM / 110574;
  const dLng = radiusM / (111320 * Math.cos((lat * Math.PI) / 180));
  const ring: LngLat[] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n + Math.PI / n;
    ring.push([lng + dLng * Math.sin(a), lat + dLat * Math.cos(a)]);
  }
  ring.push(ring[0]!);
  return ring;
}

/** 0〜6時（深夜）と 18〜24時（夜）は夜の地図にする */
export function isNightBlock(block: number): boolean {
  return block === 0 || block === 3;
}

export function boundsOf(points: LngLat[]): [LngLat, LngLat] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return [[minX, minY], [maxX, maxY]];
}
