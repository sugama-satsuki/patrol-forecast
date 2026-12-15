/** 過去データで試す：最初に出す日・時間帯と、地図で被害のあった巡回先の見分け */
import type { SlotEval } from './model';

/** 時間帯 block のうち被害のあった最初の日。無ければほかの時間帯も入れた最初の日。被害のあった時間帯が無ければ null */
export function firstSlot(slots: SlotEval[], block: number): SlotEval | null {
  const sorted = [...slots].sort((a, b) => a.date.localeCompare(b.date) || a.block - b.block);
  return sorted.find((x) => x.block === block) ?? sorted[0] ?? null;
}

/** 巡回先 order のうち、incidents の被害が起きていた町丁目 */
export function hitSpotIds(order: number[], incidents: Array<{ t: number }>): Set<number> {
  const at = new Set(incidents.map((x) => x.t));
  return new Set(order.filter((id) => at.has(id)));
}
