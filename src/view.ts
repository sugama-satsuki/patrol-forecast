/** 画面（今日の提案・過去データで試す・過去の被害）と、一番上の切りかえ・URL の # の対応。 */

export type Mode = 'plan' | 'trial' | 'history';

/** 一番上の切りかえに並ぶ画面。過去データで試すは今日の提案の中にある */
export const MODES: Array<{ v: Mode; label: string }> = [
  { v: 'plan', label: '今日の提案' },
  { v: 'history', label: '過去の被害' },
];

/** その画面を開いているとき、一番上の切りかえで選ばれている画面 */
export function tabOf(mode: Mode): Mode {
  return mode === 'trial' ? 'plan' : mode;
}

/** 左上のパネルの「過去データで試す」ボタン。押すと go の画面に移る。過去の被害では出さない */
export function trialToggle(mode: Mode): { go: Mode; label: string; pressed: boolean } | null {
  if (mode === 'plan') return { go: 'trial', label: '過去データで試す', pressed: false };
  if (mode === 'trial') return { go: 'plan', label: '← 今日の提案に戻る', pressed: true };
  return null;
}

const HASH: Record<Mode, string> = { plan: '#plan', trial: '#trial', history: '#history' };
const ALIAS: Record<string, Mode> = { '#data': 'history', '#review': 'trial' };

export function hashOf(mode: Mode): string {
  return HASH[mode];
}

export function modeFromHash(hash: string, fallback: Mode): Mode {
  const hit = (Object.entries(HASH) as Array<[Mode, string]>).find(([, h]) => h === hash);
  return hit ? hit[0] : ALIAS[hash] ?? fallback;
}
