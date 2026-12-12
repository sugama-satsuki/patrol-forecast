import { describe, expect, test } from 'vitest';
import { compareWithFixed, formatExpected, rankOf, timesOver } from '../src/format';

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

describe('くじ引きと比べて何倍か（見出しの数字）', () => {
  test('データで選んだ巡回先の被害を、くじ引きの期待値で割り、小数1けたで出す', () => {
    expect(timesOver(30, 5.4)).toBe(5.6);
    expect(timesOver(105, 53)).toBe(2);
  });
  test('くじ引きの期待値が 0 のときは倍数を出さない（0 で割らない）', () => {
    expect(timesOver(3, 0)).toBeNull();
  });
});

describe('多発地点を毎回まわる場合との差の書き方', () => {
  test('差が多発地点の 1 割未満なら「ほぼ同じ」と書く', () => {
    expect(compareWithFixed(30, 31)).toBe('ほぼ同じ（1人少ない）');
    expect(compareWithFixed(105, 107)).toBe('ほぼ同じ（2人少ない）');
    expect(compareWithFixed(20, 20)).toBe('ほぼ同じ（同じ人数）');
  });
  test('1 割以上の差があれば、何人多いか少ないかを書く', () => {
    expect(compareWithFixed(40, 30)).toBe('10人多い');
    expect(compareWithFixed(20, 30)).toBe('10人少ない');
  });
});
