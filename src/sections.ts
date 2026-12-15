export interface Section {
  id: string;
  nav: string;
  title: string;
  lead?: string;
  body: string;
  open: boolean;
}

const escAttr = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** 開け閉めした状態が残っていればそれを、無ければ初めの状態を返す */
export function isOpen(store: Map<string, boolean>, id: string, initial: boolean): boolean {
  return store.get(id) ?? initial;
}

/** 開け閉めできる項目。title・lead・body は HTML として埋め込む */
export function sectionHtml(s: Section): string {
  return `<details class="sect" id="sec-${escAttr(s.id)}" data-nav="${escAttr(s.nav)}"${s.open ? ' open' : ''}>
    <summary><span class="sect-title">${s.title}</span>${s.lead ? `<span class="sect-lead">${s.lead}</span>` : ''}</summary>
    <div class="sect-body">${s.body}</div>
  </details>`;
}

/** 見出しの帯（line）より上に出た項目のうち最後のもの。どれも出ていなければ最初の項目 */
export function activeSection(items: Array<{ id: string; top: number }>, line: number): string | null {
  if (!items.length) return null;
  let cur = items[0]!.id;
  for (const it of items) if (it.top <= line) cur = it.id;
  return cur;
}
