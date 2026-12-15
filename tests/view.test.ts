import { describe, expect, test } from 'vitest';
import { hashOf, modeFromHash, MODES, tabOf, trialToggle } from '../src/view';

describe('画面の切り替え：今日の提案（過去データで試す を含む）・過去の被害', () => {
  test('一番上の切りかえは、今日の提案 → 過去の被害（根拠）の順に2つだけ並び、予測の成績は無い', () => {
    expect(MODES.map((m) => m.v)).toEqual(['plan', 'history']);
    expect(MODES.map((m) => m.label)).toEqual(['今日の提案', '過去の被害']);
  });
  test('過去データで試している間も、一番上の切りかえは「今日の提案」が選ばれている', () => {
    expect(tabOf('trial')).toBe('plan');
    expect(tabOf('plan')).toBe('plan');
    expect(tabOf('history')).toBe('history');
  });
  test('URL の # で開く画面を決められ、開いている画面を # に書ける', () => {
    expect(modeFromHash('#plan', 'history')).toBe('plan');
    expect(modeFromHash('#trial', 'plan')).toBe('trial');
    expect(modeFromHash('#history', 'plan')).toBe('history');
    for (const m of ['plan', 'trial', 'history'] as const) expect(modeFromHash(hashOf(m), 'plan')).toBe(m);
  });
  test('前の URL も開ける：#review は過去データで試す、#data は過去の被害', () => {
    expect(modeFromHash('#review', 'plan')).toBe('trial');
    expect(modeFromHash('#data', 'plan')).toBe('history');
  });
  test('# が無いか知らない値なら、今日の提案で開く', () => {
    expect(modeFromHash('', 'plan')).toBe('plan');
    expect(modeFromHash('#unknown', 'plan')).toBe('plan');
  });
});

describe('左上のパネルの「過去データで試す」ボタン', () => {
  test('今日の提案では「過去データで試す」を出し、押すと過去データで試すに移る', () => {
    expect(trialToggle('plan')).toEqual({ go: 'trial', label: '過去データで試す', pressed: false });
  });
  test('過去データで試しているときは、同じボタンで今日の提案に戻れる', () => {
    expect(trialToggle('trial')).toEqual({ go: 'plan', label: '← 今日の提案に戻る', pressed: true });
  });
  test('過去の被害ではボタンを出さない', () => {
    expect(trialToggle('history')).toBeNull();
  });
});
