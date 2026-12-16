import { describe, expect, test } from 'vitest';
import { addPatrolLayers, type MachMap } from '../src/map';

type Layer = { id: string; type: string; source?: string; paint?: Record<string, unknown>; layout?: Record<string, unknown> };

function fakeMap(): { map: MachMap; layers: Layer[] } {
  const layers: Layer[] = [];
  const map = {
    addSource: () => undefined,
    addLayer: (l: object) => { layers.push(l as Layer); },
    getStyle: () => ({ layers: [] }),
  } as unknown as MachMap;
  return { map, layers };
}

describe('地図で強調する町丁目の描き方', () => {
  const { map, layers } = fakeMap();
  addPatrolLayers(map, { dark: false, photo: false });
  const ids = layers.map((l) => l.id);
  const hl = layers.find((l) => l.id === 'highlight')!;

  test('強調の円は、被害の円の下に敷いて、外側に黄色がはみ出すようにする', () => {
    expect(ids.indexOf('highlight')).toBeLessThan(ids.indexOf('history'));
    expect(JSON.stringify(hl.paint!['circle-radius'])).toContain('"+"');
  });
  test('強調の円は塗りの色で描く（中が透明な円の輪は、この地図では描かれない）', () => {
    expect(String(hl.paint!['circle-color'])).not.toMatch(/rgba\(.*,\s*0\)/);
    expect(hl.paint!['circle-opacity']).toBeGreaterThan(0.5);
  });
  test('順位の文字は、被害の円より上に出す', () => {
    expect(ids.indexOf('highlight-labels')).toBeGreaterThan(ids.indexOf('history'));
  });
});
