const WAT_OFFSET_MS = 60 * 60 * 1000; // West Africa Time (Africa/Lagos) = UTC+1, no DST
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function parseValidDate(input?: Date | string | number | null): Date | null {
  if (input === null || input === undefined || input === "") return null;
  const d = input instanceof Date ? new Date(input.getTime()) : new Date(input);
  return Number.isNaN(d.getTime()) ? null : d;
}

function toWatShifted(d: Date): Date {
  return new Date(d.getTime() + WAT_OFFSET_MS);
}

/** "24 Nov 2026" in WAT (UTC+1), independent of host runtime timezone. */
export function formatDateWAT(input?: Date | string | number | null): string {
  const d = parseValidDate(input);
  if (!d) return "—";
  const w = toWatShifted(d);
  const month = MONTHS[w.getUTCMonth()] ?? "Jan";
  return `${w.getUTCDate()} ${month} ${w.getUTCFullYear()}`;
}

/** "Thu 4 Dec 2026" in WAT. */
export function formatShortWeekdayDateWAT(input?: Date | string | number | null): string {
  const d = parseValidDate(input);
  if (!d) return "—";
  const w = toWatShifted(d);
  const wd = WEEKDAYS[w.getUTCDay()] ?? "Mon";
  const month = MONTHS[w.getUTCMonth()] ?? "Jan";
  return `${wd} ${w.getUTCDate()} ${month} ${w.getUTCFullYear()}`;
}

/** "09:12" in WAT (24-hour). */
export function formatTimeWAT(input?: Date | string | number | null): string {
  const d = parseValidDate(input);
  if (!d) return "—";
  const w = toWatShifted(d);
  const hh = String(w.getUTCHours()).padStart(2, "0");
  const mm = String(w.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** "24 Nov 2026, 15:04 WAT" — deterministic across browsers & Edge PoPs. */
export function formatDateTimeWAT(input?: Date | string | number | null): string {
  const d = parseValidDate(input);
  if (!d) return "—";
  return `${formatDateWAT(d)}, ${formatTimeWAT(d)} WAT`;
}

/** "Sat 30 Nov, 09:12" in WAT. */
export function formatCompactDayTimeWAT(input?: Date | string | number | null): string {
  const d = parseValidDate(input);
  if (!d) return "—";
  const w = toWatShifted(d);
  const wd = WEEKDAYS[w.getUTCDay()] ?? "Mon";
  const month = MONTHS[w.getUTCMonth()] ?? "Jan";
  return `${wd} ${w.getUTCDate()} ${month}, ${formatTimeWAT(d)}`;
}

/** "YYYY-MM-DD" in WAT wall-clock calendar. */
export function watDateKey(input?: Date | string | number | null): string {
  const d = parseValidDate(input) ?? new Date();
  const w = toWatShifted(d);
  const y = w.getUTCFullYear();
  const m = String(w.getUTCMonth() + 1).padStart(2, "0");
  const day = String(w.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Converts a WAT calendar date ("YYYY-MM-DD") + optional "HH:MM" into a UTC Date. */
export function watWallClockToUtc(dateStr: string, timeStr = "00:00"): Date {
  const [yStr, mStr, dStr] = dateStr.split("-");
  const [hhStr, mmStr] = timeStr.split(":");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const hh = Number(hhStr ?? "0");
  const mm = Number(mmStr ?? "0");
  return new Date(Date.UTC(y, m - 1, d, hh - 1, mm, 0, 0));
}

/** Returns inclusive-start / exclusive-end UTC ISO strings for a WAT calendar date. */
export function watDayBoundsUtc(dateKey: string): { startIso: string; endIso: string } {
  const start = watWallClockToUtc(dateKey, "00:00");
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { startIso: start.toISOString(), endIso: end.toISOString() };
}

/** Human-readable elapsed duration e.g. "2 days 4 hours" or "9 min". */
export function formatElapsedDuration(fromIso: string, now: Date = new Date()): string {
  const from = parseValidDate(fromIso);
  if (!from) return "—";
  const diffMs = Math.max(0, now.getTime() - from.getTime());
  const totalMin = Math.floor(diffMs / 60_000);
  if (totalMin < 60) return `${totalMin} min`;
  const totalHours = Math.floor(totalMin / 60);
  if (totalHours < 24) {
    const remMin = totalMin % 60;
    return remMin > 0 ? `${totalHours} hr ${remMin} min` : `${totalHours} hr`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  const dayLabel = days === 1 ? "1 day" : `${days} days`;
  const hrLabel = remHours === 1 ? "1 hour" : `${remHours} hours`;
  return remHours > 0 ? `${dayLabel} ${hrLabel}` : dayLabel;
}

/** Adds calendar days in UTC/WAT cleanly (WAT has no DST). */
export function addDays(input: Date, days: number): Date {
  return new Date(input.getTime() + days * 24 * 60 * 60 * 1000);
}
