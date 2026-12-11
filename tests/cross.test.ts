import { describe, expect, test } from 'vitest';
import { crossTab, DIMENSIONS, heatBin, heatBins, type CrossContext, type HistoryRow } from '../src/history';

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
  test('最高気温は、区切りの値がどちらに入るか分かる名前で 4 つに分け、横に置くと低い→高いの順に並べる', () => {
    const t = crossTab(rows, ctx, 'type', 'temp', 'count');
    expect(t.colLabels).toEqual(['20℃未満', '20〜24.9℃', '25〜29.9℃', '30℃以上']);
    expect(t.cells[0]! .map((n, j) => n + t.cells[1]![j]!)).toEqual([1, 2, 0, 1]);
  });
  test('最高気温を縦に置くと、高い気温を上にする', () => {
    const t = crossTab(rows, ctx, 'temp', 'type', 'count');
    expect(t.rowLabels).toEqual(['30℃以上', '25〜29.9℃', '20〜24.9℃', '20℃未満']);
    expect(t.cells.map((r) => r[0]! + r[1]!)).toEqual([1, 0, 2, 1]);
    expect(t.days.map((r) => r[0])).toEqual([1, 0, 1, 1]);
  });
  test('ちょうど 25℃ の日は「25〜29.9℃」に入る', () => {
    const t = crossTab([[0, 1, 0, 9, 0]], { ...ctx, tmax: [25, null, null, null] }, 'type', 'temp', 'count');
    expect(t.cells[0]).toEqual([0, 0, 1, 0]);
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

describe('掛け合わせの表：色の区切り（凡例）', () => {
  test('件数は、色ごとに何件から何件までかを整数で出す（0件は色なし）', () => {
    expect(heatBins(653, 'count')).toEqual([
      { bin: 0, label: '1〜163件' },
      { bin: 1, label: '164〜326件' },
      { bin: 2, label: '327〜489件' },
      { bin: 3, label: '490〜653件' },
    ]);
  });
  test('件数が少なくて区切れない色は出さない', () => {
    expect(heatBins(2, 'count')).toEqual([{ bin: 1, label: '1件' }, { bin: 3, label: '2件' }]);
  });
  test('1日あたりは、色ごとの上の値を出す', () => {
    expect(heatBins(4.2, 'perDay').map((b) => b.label)).toEqual(['〜1.05件', '〜2.10件', '〜3.15件', '〜4.20件']);
  });
  test('マスの色は凡例の区切りと同じ（区切りの値は下の色に入る）', () => {
    expect([1, 163, 164, 326, 327, 490, 653].map((v) => heatBin(v, 653))).toEqual([0, 0, 1, 1, 2, 3, 3]);
    expect(heatBin(0, 653)).toBe(-1);
  });
});
