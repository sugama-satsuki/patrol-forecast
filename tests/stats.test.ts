import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { cityStats, findStatType, kobanStats, rankCities, searchBook, type KobanCounts, type PenalByCity, type StatsText } from '../src/stats';

const types = [
  { key: 'total', label: '刑法犯総数', group: null, subtotal: true },
  { key: 'theft', label: '窃盗犯計', group: '窃盗犯', subtotal: true },
  { key: 'burglary', label: '侵入盗', group: '窃盗犯', subtotal: false },
  { key: 'vehicle', label: '乗り物盗', group: '窃盗犯', subtotal: false },
];
const penal: PenalByCity = {
  year: 2024, measure: '認知件数', source: { name: '表', url: 'u', pages: '1' }, types,
  total: { name: '刑法犯総数', counts: [30, 20, 5, 15] },
  cities: [
    { city: '那覇市', counts: [20, 14, 4, 10] },
    { city: '沖縄市', counts: [8, 5, 1, 4] },
    { city: '北大東村', counts: [0, 0, 0, 0] },
    { city: '不明', counts: [2, 1, 0, 1] },
  ],
};

describe('罪種を名前で探す', () => {
  test('表の名前でも、「計」を省いても、英字のキーでも見つける', () => {
    expect(findStatType(penal, '侵入盗').key).toBe('burglary');
    expect(findStatType(penal, '窃盗犯').key).toBe('theft');
    expect(findStatType(penal, 'vehicle').key).toBe('vehicle');
    expect(findStatType(penal, undefined).key).toBe('total');
  });
  test('知らない罪種は、選べるものを挙げて断る', () => {
    expect(() => findStatType(penal, '強盗')).toThrow(/刑法犯総数、窃盗犯計、侵入盗、乗り物盗/);
  });
});

describe('市町村ごとの件数（統計書の実績）', () => {
  test('市町村のすべての罪種の件数と、刑法犯総数の県内順位を返す', () => {
    const r = cityStats(penal, '那覇市')!;
    expect(r.counts).toEqual({ 刑法犯総数: 20, 窃盗犯計: 14, 侵入盗: 4, 乗り物盗: 10 });
    expect(r.rank).toBe(1);
    expect(r.shareOfOkinawa).toBeCloseTo(20 / 30);
  });
  test('不明や件数0の市町村には順位を付けない', () => {
    expect(cityStats(penal, '不明')!.rank).toBeNull();
    expect(cityStats(penal, '北大東村')!.rank).toBeNull();
    expect(cityStats(penal, '東京都')).toBeNull();
  });
  test('罪種ごとに多い順に並べ、0件と不明は外す', () => {
    expect(rankCities(penal, 'burglary')).toEqual([{ city: '那覇市', n: 4, rank: 1 }, { city: '沖縄市', n: 1, rank: 2 }]);
  });
});

describe('交番・駐在所ごとの件数（統計書の実績）', () => {
  const koban: KobanCounts = {
    year: 2024, measure: '認知件数', source: { name: '表', url: 'u', pages: '1' }, types,
    stations: [
      { station: '那覇警察署', total: [12, 8, 2, 6], koban: [{ name: '県庁前', counts: [10, 7, 2, 5] }, { name: '不明', counts: [2, 1, 0, 1] }] },
      { station: '沖縄警察署', total: [5, 3, 1, 2], koban: [{ name: '胡屋', counts: [5, 3, 1, 2] }] },
    ],
  };
  test('警察署の名前は「警察署」「署」を省いてもよく、交番を多い順に並べる', () => {
    const r = kobanStats(koban, '那覇', 'theft');
    expect(r.station).toBe('那覇警察署');
    expect(r.koban).toEqual([{ name: '県庁前', n: 7 }, { name: '不明', n: 1 }]);
    expect(r.total).toBe(8);
  });
  test('知らない警察署は、選べるものを挙げて断る', () => {
    expect(() => kobanStats(koban, '中央', 'total')).toThrow(/那覇警察署、沖縄警察署/);
  });
});

describe('統計書の本文を探す', () => {
  const book: StatsText = {
    year: 2024, measure: '認知件数', source: { name: '統計書', url: 'u', pages: '' },
    pages: [
      { page: 1, pdf_page: 3, heading: '凡例', text: 'この統計書は犯罪統計規則に基づく。' },
      { page: 10, pdf_page: 12, heading: '１ 概況', text: '刑法犯の認知件数は 9,578件で、前年より増えた。\n窃盗犯は 5,896件。' },
      { page: null, pdf_page: 20, heading: null, text: '窃盗犯 の 内訳' },
    ],
  };
  test('言葉を含むページを、見出しと前後の文と一緒に返す', () => {
    const r = searchBook(book, '認知件数', 5);
    expect(r.total).toBe(1);
    expect(r.hits[0]).toMatchObject({ page: 10, pdf_page: 12, heading: '１ 概況' });
    expect(r.hits[0]!.snippet).toContain('刑法犯の認知件数は 9,578件');
  });
  test('空白の有無は気にせず探し、複数の言葉はすべて含むページだけ返す', () => {
    expect(searchBook(book, '窃盗犯の内訳', 5).hits.map((h) => h.pdf_page)).toEqual([20]);
    expect(searchBook(book, '窃盗犯 9,578', 5).hits.map((h) => h.pdf_page)).toEqual([12]);
  });
  test('返す数を limit でしぼり、見つかった総数も返す', () => {
    const r = searchBook(book, '窃盗犯', 1);
    expect(r.total).toBe(2);
    expect(r.hits).toHaveLength(1);
  });
  test('空の言葉は断る', () => {
    expect(() => searchBook(book, '  ', 5)).toThrow();
  });
});

describe('公開しているデータが、この形で読める', () => {
  const data = (f: string) => JSON.parse(fs.readFileSync(`public/data/${f}`, 'utf8'));
  test('市町村別の表：那覇市の刑法犯総数と、重要犯罪の表との一致', () => {
    const p: PenalByCity = data('penal_by_city.json');
    expect(cityStats(p, '那覇市')!.counts['刑法犯総数']).toBe(2713);
    expect(p.total.counts[0]).toBe(9578);
    const major = data('major_crimes.json');
    const naha = major.cities.find((c: { city: string }) => c.city === '那覇市').counts;
    expect(cityStats(p, '那覇市')!.counts['殺人']).toBe(naha[0]);
  });
  test('交番別の表：全署の合計が県の刑法犯総数と一致する', () => {
    const k: KobanCounts = data('koban_counts.json');
    expect(k.stations.reduce((a, s) => a + s.total[0]!, 0)).toBe(9578);
  });
  test('本文：市町村別の表のページが見つかる', () => {
    const b: StatsText = data('stats_text.json');
    expect(searchBook(b, '刑法犯罪種別市町村別認知件数', 20).hits.some((h) => h.page === 234)).toBe(true);
  });
});
