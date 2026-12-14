import { describe, expect, test } from 'vitest';
import { breakdownOf, expectedByType } from '../src/breakdown';

describe('地図のポップアップ：犯罪の内訳（実績の件数）', () => {
  const labels = ['ひったくり', '車上ねらい', '自転車盗'];
  test('件数の多い順に並べ、0件の罪種は出さない', () => {
    expect(breakdownOf([2, 0, 5], labels).map((x) => [x.label, x.n])).toEqual([['自転車盗', 5], ['ひったくり', 2]]);
  });
  test('同じ件数なら元の罪種の順に並べる', () => {
    expect(breakdownOf([3, 3, 0], labels).map((x) => x.label)).toEqual(['ひったくり', '車上ねらい']);
  });
  test('割合は全体に対する値で、足すと 1 になる', () => {
    const b = breakdownOf([1, 1, 2], labels);
    expect(b.map((x) => x.share)).toEqual([0.5, 0.25, 0.25]);
  });
  test('被害が無ければ空', () => {
    expect(breakdownOf([0, 0, 0], labels)).toEqual([]);
  });
});

describe('地図のポップアップ：罪種ごとの見込み（予測）', () => {
  const base = { '7': { bike: [0.1, 0.2, 0.3, 0.4], purse: [0, 0, 0, 0.05], car: [0.01, 0, 0, 0] } };
  test('選んだ時間帯の見込みに、状況の倍率を掛けて、大きい順に出す（0 は出さない）', () => {
    const r = expectedByType(base, 7, { bike: 0.5, purse: 2 }, 3, { bike: '自転車盗', purse: 'ひったくり', car: '車上ねらい' });
    expect(r.map((x) => x.label)).toEqual(['自転車盗', 'ひったくり']);
    expect(r[0]!.v).toBeCloseTo(0.2);
    expect(r[1]!.v).toBeCloseTo(0.1);
  });
  test('見込みの無い町丁目は空', () => {
    expect(expectedByType(base, 99, {}, 0, {})).toEqual([]);
  });
});
