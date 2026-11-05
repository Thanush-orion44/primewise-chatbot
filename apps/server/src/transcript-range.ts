const DAY = 86_400_000;
const IST_OFFSET = 5.5 * 3_600_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Start of an IST calendar day, as a UTC ISO string. */
const istDayStart = (ymd: string): number => Date.parse(`${ymd}T00:00:00Z`) - IST_OFFSET;
const istYmd = (ms: number): string => new Date(ms + IST_OFFSET).toISOString().slice(0, 10);

export interface TranscriptRange {
  from: string;
  to: string;
  label: string;
  fromDay: string;
  toDay: string;
}

/** `from` and `to` are IST dates (YYYY-MM-DD), both inclusive. Default: the last 7 days including today. Max 92 days. */
export function parseRange(q: { from?: string; to?: string }, now: Date): TranscriptRange | null {
  const today = istYmd(now.getTime());
  const toDay = q.to ?? today;
  const fromDay = q.from ?? istYmd(istDayStart(toDay) + IST_OFFSET - 6 * DAY);
  if (!DATE.test(toDay) || !DATE.test(fromDay)) return null;
  const a = istDayStart(fromDay);
  const b = istDayStart(toDay) + DAY;
  if (Number.isNaN(a) || Number.isNaN(b) || b <= a || b - a > 92 * DAY) return null;
  return { from: new Date(a).toISOString(), to: new Date(b).toISOString(), fromDay, toDay, label: `${fromDay} to ${toDay} (IST)` };
}
