// Index 4 is 'thu' — matches vehicles.json exactly.
export const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type DayKey = (typeof DAY_KEYS)[number];

// getUTCDay — machine timezone is irrelevant. See journal.md Decision 13.
export function getDayKey(date: Date): DayKey {
  return DAY_KEYS[date.getUTCDay()];
}
