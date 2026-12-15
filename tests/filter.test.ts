import { describe, expect, test } from 'vitest';
import { activeFilterLabel, applyFilters, describeFilters, emptyFilters, facetCounts, FILTER_DIMS, funnel, matchesDay, type FilterContext } from '../src/filter';
import type { HistoryRow } from '../src/history';

// 2023-01-02（月）から：0=月 雨5mm 18℃、1=火 降らない 31℃、2=水 大雨 22℃、3=木 欠測
const ctx: FilterContext = {
  start: '2023-01-02',
  precip: [5, 0, 20, null],
  tmax: [18, 31, 22, null],
  years: [2023],
  types: ['自転車盗', 'オートバイ盗', '車上ねらい'],
  places: ['道路上', '駐車（輪）場'],
  locks: ['施錠せず', '施錠した', ''],
};
// [市, 町丁目, 日, 時, 罪種, 場所, 詳細, 施錠, 町名]
const rows: HistoryRow[] = [
  [0, 1, 0, 20, 0, 0, 0, 0, 0], // 月 夜 雨 自転車盗 道路上 施錠せず
  [0, 1, 0, 9, 1, 1, 0, 1, 0], // 月 午前 雨 オートバイ盗 駐車場 施錠した
  [0, 1, 1, 22, 0, 1, 0, 0, 0], // 火 夜 降らない 自転車盗 駐車場 施錠せず
  [0, 1, 2, -1, 2, 0, 0, 2, 0], // 水 時刻不明 大雨 車上ねらい 道路上 施錠の記載なし
  [0, 1, 3, 3, 0, 0, 0, 0, 0], // 木 深夜 欠測 自転車盗
];

describe('絞り込み：組み合わせ方', () => {
  test('何も選ばなければ全件', () => {
    expect(applyFilters(rows, ctx, emptyFilters())).toHaveLength(5);
  });
  test('同じ項目の中は「または」：罪種で自転車盗とオートバイ盗を選ぶと 4件', () => {
    expect(applyFilters(rows, ctx, { ...emptyFilters(), type: [0, 1] })).toHaveLength(4);
  });
  test('項目どうしは「かつ」：自転車盗かつ夜かつ駐車場は 1件', () => {
    expect(applyFilters(rows, ctx, { ...emptyFilters(), type: [0], block: [3], place: [1] })).toEqual([rows[2]]);
  });
  test('天気は 降らない・雨・大雨 を選べ、欠測の日の被害は天気を選ぶと外れる', () => {
    expect(applyFilters(rows, ctx, { ...emptyFilters(), weather: [1, 2] })).toEqual([rows[0], rows[1], rows[3]]);
  });
  test('最高気温は 4つの区切りで選べる（30℃以上）', () => {
    expect(applyFilters(rows, ctx, { ...emptyFilters(), temp: [3] })).toEqual([rows[2]]);
  });
  test('時間帯を選ぶと、時刻の分からない被害は外れる', () => {
    expect(applyFilters(rows, ctx, { ...emptyFilters(), block: [0, 1, 2, 3] })).toHaveLength(4);
  });
  test('曜日（月曜はじまり）・月で選べる', () => {
    expect(applyFilters(rows, ctx, { ...emptyFilters(), dow: [1, 2] })).toEqual([rows[2], rows[3]]);
    expect(applyFilters(rows, ctx, { ...emptyFilters(), month: [1] })).toHaveLength(5);
    expect(applyFilters(rows, ctx, { ...emptyFilters(), month: [2] })).toHaveLength(0);
  });
  test('施錠の記載の無い被害も「記載なし」として選べる', () => {
    const lock = FILTER_DIMS.find((d) => d.key === 'lock')!;
    expect(lock.options(ctx).map((o) => o.label)).toEqual(['施錠せず', '施錠した', '記載なし']);
    expect(applyFilters(rows, ctx, { ...emptyFilters(), lock: [2] })).toEqual([rows[3]]);
  });
});

describe('絞り込み：選ぶと何件になるか', () => {
  test('ほかの項目の条件を当てたうえで、その選択肢を選んだときの件数を出す', () => {
    const f = { ...emptyFilters(), type: [0] };
    const c = facetCounts(rows, ctx, f);
    expect(c.block).toEqual([1, 0, 0, 2]); // 自転車盗のうち 深夜1・夜2
    expect(c.type).toEqual([3, 1, 1]); // 罪種そのものは、罪種の条件を外して数える
  });
});

describe('絞り込み：どう減ったか', () => {
  test('選んだ条件を上から順に当てたときの件数', () => {
    const f = { ...emptyFilters(), type: [0], block: [3] };
    expect(funnel(rows, ctx, f).map((s) => [s.label, s.n])).toEqual([
      ['すべて', 5],
      ['時間帯：夜（18〜24時）', 2],
      ['罪種：自転車盗', 2],
    ]);
  });
});

describe('絞り込み：日数（1日あたりの分母）', () => {
  test('日で決まる条件（年・月・曜日・天気・気温）に合う日だけを数える', () => {
    const f = { ...emptyFilters(), weather: [1, 2] };
    expect([0, 1, 2, 3].filter((d) => matchesDay(d, ctx, f))).toEqual([0, 2]);
  });
  test('時間帯や罪種は日数に関係しない', () => {
    const f = { ...emptyFilters(), block: [3], type: [0] };
    expect([0, 1, 2, 3].filter((d) => matchesDay(d, ctx, f))).toEqual([0, 1, 2, 3]);
  });
});

describe('絞り込み：条件を文にする', () => {
  test('何も選ばなければ「すべての被害」', () => {
    expect(describeFilters(emptyFilters(), ctx, '那覇市')).toBe('那覇市で起きた、すべての被害');
  });
  test('続いた月は「7〜9月」とまとめ、項目の中は「・」、天気は「か」でつなぐ', () => {
    const f = { ...emptyFilters(), month: [7, 8, 9], dow: [4, 5], block: [3], weather: [1, 2], type: [0, 1] };
    expect(describeFilters(f, { ...ctx, years: [2023] }, '那覇市')).toBe('7〜9月・金・土曜・夜（18〜24時）・雨か大雨の日に、那覇市で起きた自転車盗・オートバイ盗');
  });
  test('場所と施錠は、後ろにかっこで書く', () => {
    const f = { ...emptyFilters(), place: [1], lock: [0] };
    expect(describeFilters(f, ctx, '沖縄県全体')).toBe('沖縄県全体で起きた、すべての被害（場所：駐車（輪）場、施錠：施錠せず）');
  });
});

describe('いま絞っている条件の見出し（左のパネル）', () => {
  test('何も選んでいなければ「絞っていません」', () => {
    expect(activeFilterLabel(emptyFilters())).toBe('絞っていません');
  });
  test('選んだ項目の名前を、左のパネルに並ぶ順で数と一緒に出す', () => {
    const f = { ...emptyFilters(), weather: [1], block: [3], year: [2024] };
    expect(activeFilterLabel(f)).toBe('年・時間帯・天気で絞っています（3つ）');
  });
  test('同じ項目で2つ選んでも、項目としては1つと数える', () => {
    expect(activeFilterLabel({ ...emptyFilters(), month: [1, 2] })).toBe('月で絞っています（1つ）');
  });
});
