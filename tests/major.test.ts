import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { majorOf, majorRanking, majorTotals, type MajorCrimes } from '../src/major';

const data = JSON.parse(readFileSync('public/data/major_crimes.json', 'utf8')) as MajorCrimes;

describe('重要犯罪のデータ（県警の統計書から取り出した値）', () => {
  it('6つの罪種の県全体の件数が、統計書の総数（殺人17・強盗10・放火9・不同意性交等55・略取誘拐9・不同意わいせつ87）と合う', () => {
    expect(majorTotals(data).byType).toEqual([17, 10, 9, 55, 9, 87]);
  });
  it('重要犯罪の県全体の件数が、統計書の本文にある 187件と合う', () => {
    expect(majorTotals(data).total).toBe(187);
  });
  it('41市町村と「不明」の 42行がある', () => {
    expect(data.cities).toHaveLength(42);
    expect(data.cities.at(-1)!.city).toBe('不明');
  });
});

describe('市町村の並べ方', () => {
  const ranking = majorRanking(data);
  it('件数の多い順に並び、いちばん多いのは那覇市の 51件', () => {
    expect(ranking[0]).toMatchObject({ city: '那覇市', total: 51 });
    for (let i = 1; i < ranking.length; i++) {
      if (ranking[i]!.city === '不明') continue;
      expect(ranking[i - 1]!.total).toBeGreaterThanOrEqual(ranking[i]!.total);
    }
  });
  it('0件の市町村は並べない', () => {
    expect(ranking.every((r) => r.total > 0)).toBe(true);
    expect(ranking.some((r) => r.city === '国頭村')).toBe(false);
  });
  it('「不明」は件数にかかわらず最後に置く', () => {
    expect(ranking.at(-1)!.city).toBe('不明');
  });
});

describe('1つの市町村を見る', () => {
  it('那覇市の内訳は 殺人3・強盗4・放火5・不同意性交等19・略取誘拐1・不同意わいせつ19', () => {
    expect(majorOf(data, '那覇市')).toMatchObject({ counts: [3, 4, 5, 19, 1, 19], total: 51, rank: 1 });
  });
  it('0件の市町村も、0件として返す（データが無いのとは分ける）', () => {
    expect(majorOf(data, '国頭村')).toMatchObject({ total: 0, rank: null });
  });
  it('統計書に無い名前は null', () => {
    expect(majorOf(data, '架空市')).toBeNull();
  });
});
