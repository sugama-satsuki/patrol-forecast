/** 一番上の切りかえ（先月の振り返り・今日の提案・過去の被害）と、URL の # の対応。 */

export type Mode = 'review' | 'plan' | 'history';

export const MODES: Array<{ v: Mode; label: string }> = [
  { v: 'review', label: '先月の振り返り' },
  { v: 'plan', label: '今日の提案' },
  { v: 'history', label: '過去の被害' },
];

const HASH: Record<Mode, string> = { review: '#review', plan: '#plan', history: '#history' };
const ALIAS: Record<string, Mode> = { '#data': 'history' };

export function hashOf(mode: Mode): string {
  return HASH[mode];
}

export function modeFromHash(hash: string, fallback: Mode): Mode {
  const hit = (Object.entries(HASH) as Array<[Mode, string]>).find(([, h]) => h === hash);
  return hit ? hit[0] : ALIAS[hash] ?? fallback;
}
