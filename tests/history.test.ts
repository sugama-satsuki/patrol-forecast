import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { crossTab, dateOf, filterHistory, monthlyCounts, highlightTowns, townCounts, townProfile, type HistoryRow } from '../src/history';

// [市区町村, 町丁目(-1=代表点なし), 開始日からの日数, 時(-1=不明), 罪種]
const rows: HistoryRow[] = [
  [0, 10, 0, 20, 0], // 2023-01-01（日）20時
  [0, 10, 1, 3, 1], // 2023-01-02（月）3時
  [0, -1, 31, 12, 0], // 2023-02-01（水）12時・場所が分からない
  [1, 20, 365, -1, 0], // 2024-01-01（月）時刻不明
  [1, 20, 366, 23, 1], // 2024-01-02（火）23時
];
const START = '2023-01-01';

describe('過去の記録：日付の読み取り', () => {
  test('開始日からの日数を日付に戻せる（うるう年をまたいでもずれない）', () => {
    expect(dateOf(START, 0)).toBe('2023-01-01');
    expect(dateOf(START, 365)).toBe('2024-01-01');
    expect(dateOf(START, 365 + 59)).toBe('2024-02-29');
  });
});

describe('過去の記録：絞り込み', () => {
  test('条件なしなら全件を残す', () => {
    expect(filterHistory(rows, START, {})).toHaveLength(5);
  });
  test('地域・年・罪種で絞り込める', () => {
    expect(filterHistory(rows, START, { city: 1 })).toHaveLength(2);
    expect(filterHistory(rows, START, { year: 2023 })).toHaveLength(3);
    expect(filterHistory(rows, START, { type: 1 })).toHaveLength(2);
    expect(filterHistory(rows, START, { city: 0, year: 2023, type: 0 })).toHaveLength(2);
  });
  test('時間帯で絞ると、時刻の分からない被害は外れる', () => {
    expect(filterHistory(rows, START, { block: 3 }).map((r) => r[3])).toEqual([20, 23]);
    expect(filterHistory(rows, START, { block: 0 }).map((r) => r[3])).toEqual([3]);
  });
});

describe('過去の記録：月ごとの件数', () => {
  test('期間の全ての月を、被害が無い月も 0 件として並べる', () => {
    const m = monthlyCounts(rows, START, '2023-01', '2024-01');
    expect(m).toHaveLength(13);
    expect(m[0]).toEqual({ month: '2023-01', n: 2 });
    expect(m[1]).toEqual({ month: '2023-02', n: 1 });
    expect(m[2]).toEqual({ month: '2023-03', n: 0 });
    expect(m[12]).toEqual({ month: '2024-01', n: 2 });
  });
  test('月の合計は絞り込んだ件数と一致する', () => {
    const m = monthlyCounts(rows, START, '2023-01', '2024-12');
    expect(m.reduce((a, x) => a + x.n, 0)).toBe(rows.length);
  });
});

describe('過去の記録：曜日×時刻の表', () => {
  test('曜日（月曜はじまり）と時刻の升に数え、時刻の分からない件数は別に数える', () => {
    const t = crossTab(rows, { start: START, from: 0, to: 0, precip: [], tmax: [], types: [], years: [] }, 'dow', 'hour', 'count');
    const cells = t.cells;
    expect(cells).toHaveLength(7);
    expect(cells[0]).toHaveLength(24);
    expect(cells[6]![20]).toBe(1); // 日曜 20時
    expect(cells[0]![3]).toBe(1); // 月曜 3時
    expect(cells[2]![12]).toBe(1); // 水曜 12時
    expect(cells[1]![23]).toBe(1); // 火曜 23時
    expect(t.excluded.unknownHour).toBe(1);
  });
});

describe('過去の記録：町丁目ごとの件数', () => {
  test('代表点のある町丁目だけを数え、多い順に並べる', () => {
    const c = townCounts(rows);
    expect(c).toEqual([
      { town: 10, n: 2 },
      { town: 20, n: 2 },
    ]);
  });
});

describe('過去の記録：公開データとの突き合わせ', () => {
  const read = (f: string) => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url), 'utf8'));
  const hist = read('history.json') as {
    start: string;
    end: string;
    cities: string[];
    excluded: { noDate: number; outOfRange: number; noCity: number };
    rows: HistoryRow[];
  };
  const meta = read('meta.json') as { testMonth: string; testMonthIncidentsAll: number; incidentsTotal: number; types: unknown[] };

  test('記録の件数と外した件数を足すと、元のデータの件数とちょうど一致する', () => {
    const { noDate, outOfRange, noCity } = hist.excluded;
    expect(hist.rows.length + noDate + outOfRange + noCity).toBe(meta.incidentsTotal);
  });
  test('振り返りの月の件数が、振り返り画面の被害の件数と一致する', () => {
    const m = monthlyCounts(hist.rows, hist.start, meta.testMonth, meta.testMonth);
    expect(m[0]!.n).toBe(meta.testMonthIncidentsAll);
  });
  test('記録の日付・罪種・地域は、すべて範囲の中にある', () => {
    const last = (Date.parse(`${hist.end}T00:00:00Z`) - Date.parse(`${hist.start}T00:00:00Z`)) / 86400000;
    for (const [c, , d, h, t] of hist.rows) {
      expect(c >= 0 && c < hist.cities.length).toBe(true);
      expect(d >= 0 && d <= last).toBe(true);
      expect(h >= -1 && h <= 23).toBe(true);
      expect(t >= 0 && t < meta.types.length).toBe(true);
    }
  });
});

describe('なぜここか：町丁目ひとつの過去の被害', () => {
  // [市区町村, 町丁目, 日, 時, 罪種]
  const rows: HistoryRow[] = [
    [0, 7, 0, 20, 0],
    [0, 7, 10, 21, 1],
    [0, 7, 400, 3, 0],
    [0, 7, 800, -1, 2],
    [0, 8, 5, 20, 0],
    [0, 7, 1000, 19, 0],
  ];
  test('その町丁目の被害だけを数え、罪種・時間帯・年ごとに分ける', () => {
    const p = townProfile(rows, 7, { start: '2023-01-01', types: 3 });
    expect(p.total).toBe(5);
    expect(p.byType).toEqual([3, 1, 1]);
    expect(p.byBlock).toEqual([1, 0, 0, 3]);
    expect(p.unknownHour).toBe(1);
    expect(p.byYear).toEqual([{ year: 2023, n: 2 }, { year: 2024, n: 1 }, { year: 2025, n: 2 }]);
  });
  test('最近の被害を新しい順に出す', () => {
    const p = townProfile(rows, 7, { start: '2023-01-01', types: 3, recent: 2 });
    expect(p.recent.map((r) => r[2])).toEqual([1000, 800]);
  });
  test('振り返りでは、学びに使った日までの被害だけを数える（照らし合わせる月を混ぜない）', () => {
    const p = townProfile(rows, 7, { start: '2023-01-01', types: 3, untilDay: 900 });
    expect(p.total).toBe(4);
    expect(p.recent[0]![2]).toBe(800);
  });
});

describe('地図で強調する、被害の多い町丁目', () => {
  const counts = [{ town: 3, n: 9 }, { town: -1, n: 8 }, { town: 1, n: 5 }, { town: 7, n: 5 }, { town: 2, n: 1 }];
  test('代表点の無い被害を除いて、多い順に上から選ぶ', () => {
    expect(highlightTowns(counts, 2).towns).toEqual([{ town: 3, n: 9, rank: 1 }, { town: 1, n: 5, rank: 2 }]);
  });
  test('境目で同じ件数の町丁目が外れたら、そのことを知らせる', () => {
    expect(highlightTowns(counts, 2).tiedOut).toBe(1);
    expect(highlightTowns(counts, 3).tiedOut).toBe(0);
  });
  test('同じ件数の町丁目には同じ順位を付ける', () => {
    expect(highlightTowns(counts, 3).towns.map((t) => t.rank)).toEqual([1, 2, 2]);
  });
  test('被害が無ければ何も選ばない', () => {
    expect(highlightTowns([], 5)).toEqual({ towns: [], tiedOut: 0 });
  });
});
