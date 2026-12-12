import { describe, expect, test } from 'vitest';
import { hashOf, modeFromHash, MODES } from '../src/view';

describe('画面の切り替え：ゴールの3つ（先月の振り返り・今日の提案・過去の被害）', () => {
  test('一番上の切りかえは、先月の振り返り → 今日の提案 → 過去の被害（根拠）の順に3つだけ並ぶ', () => {
    expect(MODES.map((m) => m.v)).toEqual(['review', 'plan', 'history']);
    expect(MODES.map((m) => m.label)).toEqual(['先月の振り返り', '今日の提案', '過去の被害']);
  });
  test('URL の # で開く画面を決められ、開いている画面を # に書ける（前の #data も過去の被害で開く）', () => {
    expect(modeFromHash('#data', 'review')).toBe('history');
    expect(modeFromHash('#review', 'history')).toBe('review');
    expect(modeFromHash('#plan', 'review')).toBe('plan');
    for (const m of ['history', 'review', 'plan'] as const) expect(modeFromHash(hashOf(m), 'review')).toBe(m);
  });
  test('# が無いか知らない値なら、先月の振り返りで開く', () => {
    expect(modeFromHash('', 'review')).toBe('review');
    expect(modeFromHash('#unknown', 'review')).toBe('review');
  });
});
