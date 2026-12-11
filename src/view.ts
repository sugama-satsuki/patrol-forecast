/** 画面（過去のデータ／パトロールのシミュレーション）と、その中の見方、URL の # の対応。 */

export type Mode = 'review' | 'plan' | 'history';
export type View = 'data' | 'patrol';

const HASH: Record<Mode, string> = { history: '#data', review: '#review', plan: '#plan' };

export function viewOf(mode: Mode): View {
  return mode === 'history' ? 'data' : 'patrol';
}

export function hashOf(mode: Mode): string {
  return HASH[mode];
}

export function modeFromHash(hash: string, fallback: Mode): Mode {
  const hit = (Object.entries(HASH) as Array<[Mode, string]>).find(([, h]) => h === hash);
  return hit ? hit[0] : fallback;
}
