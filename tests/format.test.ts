import { describe, expect, test } from 'vitest';
import { formatExpected, rankOf } from '../src/format';

describe('見込みの件数の書き方', () => {
  test('柱の高さが違う町丁目は、吹き出しの数字も違って見える（小さな値を 0.00 に丸めない）', () => {
    expect(formatExpected(0.0237)).toBe('0.024件');
    expect(formatExpected(0.0201)).toBe('0.020件');
    expect(formatExpected(0.0049)).toBe('0.0049件');
    expect(formatExpected(0.0021)).not.toBe(formatExpected(0.0049));
  });
  test('1件以上は小数1けた、0件は 0、ごく小さい値は「未満」と書く', () => {
    expect(formatExpected(1.234)).toBe('1.2件');
    expect(formatExpected(0)).toBe('0件');
    expect(formatExpected(0.0004)).toBe('0.001件未満');
  });
});

describe('見込みの順位', () => {
  test('見込みの大きい順に 1位から数え、同じ値は同じ順位にする', () => {
    const risks = new Map([[1, 0.02], [2, 0.05], [3, 0.02], [4, 0.001]]);
    const rank = rankOf(risks);
    expect(rank.get(2)).toBe(1);
    expect(rank.get(1)).toBe(2);
    expect(rank.get(3)).toBe(2);
    expect(rank.get(4)).toBe(4);
  });
});
