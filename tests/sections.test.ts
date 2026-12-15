import { describe, expect, it } from 'vitest';
import { activeSection, isOpen, sectionHtml } from '../src/sections';

describe('項目の開け閉め', () => {
  it('まだ触っていない項目は、決めておいた初めの状態になる', () => {
    expect(isOpen(new Map(), 'towns', true)).toBe(true);
    expect(isOpen(new Map(), 'days', false)).toBe(false);
  });
  it('一度開け閉めした項目は、描き直しても同じ状態のまま', () => {
    const store = new Map([['days', true], ['towns', false]]);
    expect(isOpen(store, 'days', false)).toBe(true);
    expect(isOpen(store, 'towns', true)).toBe(false);
  });
});

describe('項目の見た目', () => {
  const html = sectionHtml({ id: 'months', nav: '月ごと', title: '月ごとの被害', lead: 'いちばん多い 10月 270件', body: '<p>中身</p>', open: true });
  it('見出しと要点を、閉じていても見える場所（summary）に出す', () => {
    expect(html).toMatch(/<summary>[^]*月ごとの被害[^]*いちばん多い 10月 270件[^]*<\/summary>/);
  });
  it('目次の名前と、移動先の id を持つ', () => {
    expect(html).toContain('id="sec-months"');
    expect(html).toContain('data-nav="月ごと"');
  });
  it('開いている項目には open が付き、閉じた項目には付かない', () => {
    expect(html).toMatch(/<details[^>]* open/);
    expect(sectionHtml({ id: 'x', nav: 'x', title: 't', body: '', open: false })).not.toMatch(/<details[^>]* open/);
  });
  it('目次の名前に入った記号は、文字として出す', () => {
    expect(sectionHtml({ id: 'x', nav: 'A&"B', title: 't', body: '', open: false })).toContain('data-nav="A&amp;&quot;B"');
  });
});

describe('いま見ている項目（目次の色を付ける先）', () => {
  it('見出しの帯より上に出た項目のうち、いちばん下のもの', () => {
    expect(activeSection([{ id: 'a', top: -300 }, { id: 'b', top: 40 }, { id: 'c', top: 400 }], 80)).toBe('b');
  });
  it('まだどれも上に出ていなければ、最初の項目', () => {
    expect(activeSection([{ id: 'a', top: 200 }, { id: 'b', top: 500 }], 80)).toBe('a');
  });
  it('項目が無ければ null', () => {
    expect(activeSection([], 80)).toBeNull();
  });
});
