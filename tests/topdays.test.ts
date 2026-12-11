import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { topDays, type HistoryRow } from '../src/history';

const rows: HistoryRow[] = [
  [0, 1, 5, 20, 0],
  [0, 1, 5, 9, 1],
  [0, 2, 5, -1, 0],
  [0, 1, 7, 10, 0],
  [0, 1, 7, 11, 0],
  [0, 1, 9, 12, 0],
  [0, 1, 3, 12, 0],
  [0, 1, 3, 1, 0],
];

describe('被害の多かった日', () => {
  test('日ごとに数えて多い順に並べ、同じ件数なら古い日を先にする', () => {
    expect(topDays(rows, 3).map((d) => [d.day, d.rows.length])).toEqual([[5, 3], [3, 2], [7, 2]]);
  });
  test('その日の被害は時刻の順に並べ、時刻の分からない被害は最後にする', () => {
    expect(topDays(rows, 1)[0]!.rows.map((r) => r[3])).toEqual([9, 20, -1]);
  });
  test('被害の無い条件では空の一覧を返す', () => {
    expect(topDays([], 10)).toEqual([]);
  });
});

describe('被害の多かった日：公開データとの突き合わせ', () => {
  const hist = JSON.parse(fs.readFileSync(new URL('../public/data/history.json', import.meta.url), 'utf8')) as {
    rows: HistoryRow[];
    labels: { place: string[]; detail: string[]; lock: string[]; town: string[] };
  };
  test('すべての被害に、発生場所・場所の詳細・施錠・町丁目の名前の番号があり、一覧の範囲の中にある', () => {
    for (const r of hist.rows) {
      expect(r[5]! >= 0 && r[5]! < hist.labels.place.length).toBe(true);
      expect(r[6]! >= 0 && r[6]! < hist.labels.detail.length).toBe(true);
      expect(r[7]! >= 0 && r[7]! < hist.labels.lock.length).toBe(true);
      expect(r[8]! >= 0 && r[8]! < hist.labels.town.length).toBe(true);
    }
  });
});
