import { describe, expect, test } from 'vitest';
import { findTown, parseSpots, planWithSpots, spotsFor, type UserSpot } from '../src/spots';
import type { Town } from '../src/model';

const spot = (p: Partial<UserSpot>): UserSpot => ({
  id: 'x', name: '祭り', city: '那覇市', town: 1, date: '2026-12-24', block: null, action: 'avoid', ...p,
});

// 見込み：1 が一番高く、4 は 0
const risks = new Map([[1, 0.5], [2, 0.4], [3, 0.3], [4, 0], [5, 0.1]]);

describe('その日・時間帯・地域に当てはまるスポットを選ぶ', () => {
  const list = [
    spot({ id: 'a', block: null }),
    spot({ id: 'b', block: 3 }),
    spot({ id: 'c', block: 1 }),
    spot({ id: 'd', date: '2026-12-25' }),
    spot({ id: 'e', city: '沖縄市' }),
  ];
  test('終日のスポットと、同じ時間帯のスポットだけを使う', () => {
    expect(spotsFor(list, '那覇市', '2026-12-24', 3).map((s) => s.id)).toEqual(['a', 'b']);
  });
  test('日付や地域が違うスポットは使わない', () => {
    expect(spotsFor(list, '那覇市', '2026-12-26', 3)).toEqual([]);
    expect(spotsFor(list, '沖縄市', '2026-12-24', 0).map((s) => s.id)).toEqual(['e']);
  });
});

describe('避ける・必ず回るを巡回先に反映する', () => {
  test('スポットが無ければ、予測の上位をそのまま選ぶ', () => {
    const r = planWithSpots(risks, 3, []);
    expect(r.picked).toEqual([1, 2, 3]);
    expect(r.forced).toEqual([]);
    expect(r.avoided).toEqual([]);
  });
  test('避ける町丁目は巡回先から外し、次の町丁目で埋める', () => {
    const r = planWithSpots(risks, 3, [spot({ town: 2, action: 'avoid' })]);
    expect(r.picked).toEqual([1, 3, 5]);
    expect(r.avoided).toEqual([{ town: 2, wouldPick: true }]);
  });
  test('もともと選ばれない町丁目を避けても、巡回先は変わらない', () => {
    const r = planWithSpots(risks, 3, [spot({ town: 5, action: 'avoid' })]);
    expect(r.picked).toEqual([1, 2, 3]);
    expect(r.avoided).toEqual([{ town: 5, wouldPick: false }]);
  });
  test('必ず回る町丁目は、見込みが低くても巡回先に入れ、残りを予測で埋める', () => {
    const r = planWithSpots(risks, 3, [spot({ town: 4, action: 'visit' })]);
    expect(r.forced).toEqual([4]);
    expect(r.picked).toEqual([4, 1, 2]);
  });
  test('必ず回る町丁目が予測の上位にあっても、重ねて数えない', () => {
    const r = planWithSpots(risks, 3, [spot({ town: 1, action: 'visit' })]);
    expect(r.picked).toEqual([1, 2, 3]);
  });
  test('必ず回る町丁目がか所数より多ければ、それだけを回る', () => {
    const r = planWithSpots(risks, 2, [4, 5, 3].map((t) => spot({ town: t, action: 'visit' })));
    expect(r.picked).toEqual([4, 5, 3]);
    expect(r.overflow).toBe(true);
  });
  test('同じ町丁目に避けると必ず回るの両方があれば、必ず回るを使い、食い違いとして知らせる', () => {
    const r = planWithSpots(risks, 3, [spot({ town: 2, action: 'avoid' }), spot({ town: 2, action: 'visit' })]);
    expect(r.picked).toContain(2);
    expect(r.conflicts).toEqual([2]);
    expect(r.avoided).toEqual([]);
  });
});

describe('町丁目の名前を探す', () => {
  const towns: Town[] = [
    { id: 1, city: '那覇市', name: '牧志１丁目', lng: 0, lat: 0 },
    { id: 2, city: '那覇市', name: '牧志２丁目', lng: 0, lat: 0 },
    { id: 3, city: '那覇市', name: '字国場', lng: 0, lat: 0 },
    { id: 4, city: '沖縄市', name: '字国場', lng: 0, lat: 0 },
    { id: 5, city: '那覇市', name: '首里\u3000儀保町１丁目', lng: 0, lat: 0 },
  ];
  test('名前の中の空白は、あってもなくても見つける', () => {
    expect(findTown('首里儀保町1丁目', towns, '那覇市').id).toBe(5);
    expect(findTown('首里 儀保町１丁目', towns, '那覇市').id).toBe(5);
  });
  test('半角の数字でも見つける', () => {
    expect(findTown('牧志1丁目', towns, '那覇市').id).toBe(1);
  });
  test('「字」を省いても、ひとつに決まれば見つける', () => {
    expect(findTown('国場', towns, '那覇市').id).toBe(3);
  });
  test('いくつも当てはまるときは、候補を挙げて断る', () => {
    expect(() => findTown('牧志', towns, '那覇市')).toThrow(/牧志１丁目、牧志２丁目/);
  });
  test('見つからないときは断る', () => {
    expect(() => findTown('泊', towns, '那覇市')).toThrow(/見つかりません/);
  });
});

describe('保存したスポットを読み直す', () => {
  test('正しい形のスポットだけを読み、壊れたものは捨てる', () => {
    const good = spot({ id: 'a' });
    const raw = JSON.stringify([good, { id: 'b', name: 1 }, spot({ id: 'c', action: 'jump' as never }), spot({ id: 'd', block: 9 })]);
    expect(parseSpots(raw)).toEqual([good]);
  });
  test('保存が無い・読めないときは空', () => {
    expect(parseSpots(null)).toEqual([]);
    expect(parseSpots('{')).toEqual([]);
  });
});
