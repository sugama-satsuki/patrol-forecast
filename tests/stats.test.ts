import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { cityStats, findMethods, findStatType, kobanMethods, kobanStats, rankCities, searchBook, theftByKoban, topKoban, type KobanCounts, type PenalByCity, type StatsText, type TheftMethods } from '../src/stats';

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

describe('窃盗の手口別・交番別の件数（統計書の実績）', () => {
  const methods = [
    { key: 'burglary_total', label: '総数', group: '侵入盗', subtotal: true },
    { key: 'empty_house', label: '空き巣', group: '侵入盗', subtotal: false },
    { key: 'burglary_other', label: 'その他', group: '侵入盗', subtotal: false },
    { key: 'bike_locked', label: '自転車盗（施錠あり）', group: '乗り物盗', subtotal: false },
    { key: 'bike_unlocked', label: '自転車盗（施錠なし）', group: '乗り物盗', subtotal: false },
    { key: 'shopping', label: '買物盗', group: '非侵入盗', subtotal: false },
    { key: 'non_burglary_other', label: 'その他', group: '非侵入盗', subtotal: false },
  ];
  const theft: TheftMethods = {
    year: 2024, measure: '認知件数', source: { name: '表', url: 'u', pages: '1' }, methods,
    stations: [
      { station: '那覇警察署', total: [5, 3, 2, 4, 6, 1, 0], koban: [{ name: '県庁前', counts: [4, 3, 1, 1, 5, 1, 0] }, { name: '不明', counts: [1, 0, 1, 3, 1, 0, 0] }] },
      { station: '名護警察署', total: [2, 2, 0, 1, 1, null, 3], koban: [{ name: '大北', counts: [2, 2, 0, 1, 1, null, 3] }] },
    ],
  };
  test('手口は名前・英字のキー・「侵入盗の総数」の形で探せる', () => {
    expect(findMethods(theft, '空き巣').map((m) => m.key)).toEqual(['empty_house']);
    expect(findMethods(theft, 'bike_locked').map((m) => m.key)).toEqual(['bike_locked']);
    expect(findMethods(theft, '侵入盗の総数').map((m) => m.key)).toEqual(['burglary_total']);
    expect(findMethods(theft, '侵入盗').map((m) => m.key)).toEqual(['burglary_total']);
  });
  test('「自転車盗」のように、施錠あり・なしに分かれた手口はまとめて探す', () => {
    expect(findMethods(theft, '自転車盗').map((m) => m.key)).toEqual(['bike_locked', 'bike_unlocked']);
  });
  test('「その他」のように組がいくつもある名前や、知らない手口は、候補を挙げて断る', () => {
    expect(() => findMethods(theft, 'その他')).toThrow(/侵入盗のその他、非侵入盗のその他/);
    expect(() => findMethods(theft, '強盗')).toThrow(/空き巣/);
  });
  test('警察署の交番を、手口の件数の多い順に並べる（まとめた手口は足す）', () => {
    const r = theftByKoban(theft, '那覇', findMethods(theft, '自転車盗'));
    expect(r.station).toBe('那覇警察署');
    expect(r.koban).toEqual([{ name: '県庁前', n: 6 }, { name: '不明', n: 4 }]);
    expect(r.total).toBe(10);
  });
  test('表に列が無い手口（null）は 0 にせず、分からないとして返す', () => {
    const r = theftByKoban(theft, '名護', findMethods(theft, '買物盗'));
    expect(r.total).toBeNull();
    expect(r.koban).toEqual([{ name: '大北', n: null }]);
  });
  test('県内の交番を、手口の件数の多い順に並べる（不明と、件数の分からない交番は外す）', () => {
    expect(topKoban(theft, findMethods(theft, '空き巣'), 5)).toEqual([
      { station: '那覇警察署', name: '県庁前', n: 3 },
      { station: '名護警察署', name: '大北', n: 2 },
    ]);
    expect(topKoban(theft, findMethods(theft, '買物盗'), 5)).toEqual([{ station: '那覇警察署', name: '県庁前', n: 1 }]);
  });
  test('交番の名前から、すべての手口の件数を返す', () => {
    const r = kobanMethods(theft, '県庁前');
    expect(r).toHaveLength(1);
    expect(r[0]!.station).toBe('那覇警察署');
    expect(r[0]!.counts['侵入盗の空き巣']).toBe(3);
    expect(r[0]!.counts['非侵入盗のその他']).toBe(0);
  });
  test('公開しているデータ：手口の合計が交番別の罪種の表と合う', () => {
    const t: TheftMethods = JSON.parse(fs.readFileSync('public/data/theft_methods_koban.json', 'utf8'));
    const sum = (key: string) => t.stations.reduce((a, s) => a + (s.total[t.methods.findIndex((m) => m.key === key)] ?? 0), 0);
    expect(sum('burglary_total')).toBe(398);
    expect(topKoban(t, findMethods(t, 'ひったくり'), 3).length).toBeGreaterThan(0);
  });
});
