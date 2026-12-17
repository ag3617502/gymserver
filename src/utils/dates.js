/**
 * Date helpers. All "calendar dates" (start/end of a subscription, join date)
 * are stored as UTC midnight of that calendar day, so day arithmetic is exact.
 * "Today" is resolved in the gym's own timezone.
 */
export const DAY_MS = 24 * 60 * 60 * 1000;

/** Parse "YYYY-MM-DD" (or a Date) into a UTC-midnight Date. */
export function toCalendarDate(value) {
  if (value instanceof Date) {
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  }
  const [y, m, d] = String(value).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** Today's calendar date in the given IANA timezone, as UTC midnight. */
export function todayIn(timeZone = 'Asia/Kolkata') {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  return toCalendarDate(parts);
}

export function addDays(date, days) {
  return new Date(date.getTime() + days * DAY_MS);
}

/** Add calendar months, clamping to month end (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(date, months) {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + months;
  const d = date.getUTCDate();
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, lastDay)));
}

/** End date (inclusive) for a plan that starts on `start`. */
export function planEndDate(start, { durationMonths = 0, durationDays = 0 }) {
  const end = addDays(addMonths(start, durationMonths), durationDays);
  return addDays(end, -1);
}

export function daysBetween(from, to) {
  return Math.round((to.getTime() - from.getTime()) / DAY_MS);
}

/** Offset (ms) of `timeZone` from UTC at the given instant. */
function tzOffsetMs(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * The real instant at which a calendar day starts in `timeZone`.
 * Use it to compare calendar dates against timestamps (payments, check-ins, joins).
 */
export function zonedMidnight(calendarDate, timeZone = 'Asia/Kolkata') {
  return new Date(calendarDate.getTime() - tzOffsetMs(calendarDate, timeZone));
}

/** "YYYY-MM" -> [startOfMonth, startOfNextMonth) in UTC. */
export function monthRange(ym) {
  const [y, m] = ym.split('-').map(Number);
  return [new Date(Date.UTC(y, m - 1, 1)), new Date(Date.UTC(y, m, 1))];
}
