import { describe, expect, test } from 'vitest';
import { crossTab, DIMENSIONS, type CrossContext, type HistoryRow } from '../src/history';

// 2023-01-01（日）から 4日：降らない 0mm・雨 5mm・大雨 20mm・欠測
const ctx: CrossContext = {
  start: '2023-01-01',
  from: 0,
  to: 3,
  precip: [0, 5, 20, null],
  tmax: [18, 22, 31, null],
  types: ['自転車盗', '車上ねらい'],
  years: [2023],
};
const rows: HistoryRow[] = [
  [0, 1, 0, 20, 0], // 日・20時・降らない・18℃
  [0, 1, 1, 3, 1], // 月・3時・雨・22℃
  [0, 1, 1, -1, 0], // 月・時刻不明・雨
  [0, 1, 2, 12, 0], // 火・12時・大雨・31℃
  [0, 1, 3, 9, 1], // 水・9時・欠測
];

describe('掛け合わせの表：数え方', () => {
  test('曜日×時刻は、これまでの表と同じく月曜はじまりで数え、時刻の分からない被害は外す', () => {
    const t = crossTab(rows, ctx, 'dow', 'hour', 'count');
    expect(t.rowLabels).toEqual(['月', '火', '水', '木', '金', '土', '日']);
    expect(t.colLabels).toHaveLength(24);
    expect(t.cells[0]![3]).toBe(1); // 月 3時
    expect(t.cells[6]![20]).toBe(1); // 日 20時
    expect(t.excluded).toEqual({ unknownHour: 1, missingWeather: 0 });
  });
  test('天気は 降らない（1mm未満）・雨（1〜10mm）・大雨（10mm以上）に分け、欠測の日の被害は外す', () => {
    const t = crossTab(rows, ctx, 'weather', 'type', 'count');
    expect(t.rowLabels).toEqual(['降らない', '雨', '大雨']);
    expect(t.colLabels).toEqual(['自転車盗', '車上ねらい']);
    expect(t.cells).toEqual([[1, 0], [1, 1], [1, 0]]);
    expect(t.excluded).toEqual({ unknownHour: 0, missingWeather: 1 });
  });
  test('最高気温は 20℃未満・20〜25℃・25〜30℃・30℃以上に分ける', () => {
    const t = crossTab(rows, ctx, 'temp', 'type', 'count');
    expect(t.rowLabels).toEqual(['20℃未満', '20〜25℃', '25〜30℃', '30℃以上']);
    expect(t.cells.map((r) => r[0]! + r[1]!)).toEqual([1, 2, 0, 1]);
  });
});

describe('掛け合わせの表：1日あたり', () => {
  test('日に関わる項目（曜日・月・年・天気・気温）の日数で割る', () => {
    const t = crossTab(rows, ctx, 'weather', 'type', 'perDay');
    // 降らない日 1日・雨の日 1日・大雨の日 1日
    expect(t.days).toEqual([[1, 1], [1, 1], [1, 1]]);
    expect(t.cells).toEqual([[1, 0], [1, 1], [1, 0]]);
  });
  test('日に関わらない項目どうし（時間帯×罪種）は、期間の日数で割る', () => {
    const t = crossTab(rows, ctx, 'block', 'type', 'perDay');
    expect(t.days[0]![0]).toBe(4);
    expect(t.cells[3]![0]).toBeCloseTo(1 / 4); // 夜・自転車盗 1件 ÷ 4日
  });
  test('天気の絞り込み（雨の日だけ など）をしているときは、その日だけを日数に数える', () => {
    const t = crossTab(rows, { ...ctx, useDay: (d) => (ctx.precip[d] ?? 0) >= 1 }, 'block', 'type', 'perDay');
    expect(t.days[0]![0]).toBe(2);
  });
  test('欠測の日は、天気を使う表の日数にも入れない', () => {
    const t = crossTab(rows, ctx, 'dow', 'weather', 'perDay');
    expect(t.days[2]!).toEqual([0, 0, 0]); // 水曜は欠測なので 0日
  });
});

describe('掛け合わせの表：選べる項目', () => {
  test('曜日・時刻・時間帯・月・年・天気・最高気温・罪種を選べる', () => {
    expect(DIMENSIONS.map((d) => d.key)).toEqual(['dow', 'hour', 'block', 'month', 'year', 'weather', 'temp', 'type']);
  });
});
