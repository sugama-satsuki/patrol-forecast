import { describe, expect, test } from 'vitest';
import { firstSlot, hitSpotIds } from '../src/trial';

const s = (date: string, block: number, actual: number, model: number) => ({ date, block, actual, model });

describe('過去データで試す：最初に出す日・時間帯（いちばん良かった例から始めない）', () => {
  const slots = [s('2025-12-05', 2, 3, 3), s('2025-12-01', 2, 2, 1), s('2025-12-02', 3, 4, 1), s('2025-12-03', 3, 5, 0)];

  test('今日の提案で選んでいた時間帯のうち、被害のあった最初の日から始める', () => {
    expect(firstSlot(slots, 3)).toEqual(s('2025-12-02', 3, 4, 1));
    expect(firstSlot(slots, 2)).toEqual(s('2025-12-01', 2, 2, 1));
  });
  test('巡回先で起きた被害が一番多い時間帯（いちばん良かった例）を選ぶわけではない', () => {
    expect(firstSlot(slots, 2)).not.toEqual(s('2025-12-05', 2, 3, 3));
  });
  test('その時間帯に被害が無ければ、ほかの時間帯も入れた最初の日から始める', () => {
    expect(firstSlot(slots, 0)).toEqual(s('2025-12-01', 2, 2, 1));
  });
  test('被害のあった時間帯が無ければ出さない', () => {
    expect(firstSlot([], 3)).toBeNull();
  });
});

describe('地図：巡回先で起きた被害の見分け', () => {
  test('被害のあった巡回先だけを返す（巡回先でない場所の被害は入れない）', () => {
    const incidents = [{ t: 2 }, { t: 2 }, { t: 9 }, { t: 5 }];
    expect(hitSpotIds([1, 2, 3, 5], incidents)).toEqual(new Set([2, 5]));
  });
  test('被害が無ければ空', () => {
    expect(hitSpotIds([1, 2], [])).toEqual(new Set());
  });
});
