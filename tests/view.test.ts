import { describe, expect, test } from 'vitest';
import { hashOf, modeFromHash, viewOf } from '../src/view';

describe('画面の切り替え：過去のデータとパトロールのシミュレーション', () => {
  test('過去の記録は「過去のデータ」、振り返りと今日の提案は「シミュレーション」に入る', () => {
    expect(viewOf('history')).toBe('data');
    expect(viewOf('review')).toBe('patrol');
    expect(viewOf('plan')).toBe('patrol');
  });
  test('URL の # で開く画面を決められ、開いている画面を # に書ける', () => {
    expect(modeFromHash('#data', 'review')).toBe('history');
    expect(modeFromHash('#review', 'history')).toBe('review');
    expect(modeFromHash('#plan', 'review')).toBe('plan');
    for (const m of ['history', 'review', 'plan'] as const) expect(modeFromHash(hashOf(m), 'review')).toBe(m);
  });
  test('# が無いか知らない値なら、決めておいた画面で開く', () => {
    expect(modeFromHash('', 'review')).toBe('review');
    expect(modeFromHash('#unknown', 'review')).toBe('review');
  });
});
