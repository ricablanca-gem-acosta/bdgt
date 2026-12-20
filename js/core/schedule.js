// Recurrence rules shared by bills and income. A schedule only ever produces dates;
// whether something was paid or received lives on the linked transaction.

import { addDays, addMonths, dayInMonth, diffDays, diffMonths, formatDate, isDate, maxDate, MONTH_NAMES, minDate, monthEnd, monthOf, monthStart, ordinal, parts, weekday } from './dates.js';

export const FREQUENCIES = [
  ['once', 'One time'],
  ['weekly', 'Weekly'],
  ['biweekly', 'Every two weeks'],
  ['semimonthly', 'Twice a month'],
  ['monthly', 'Monthly'],
  ['annual', 'Yearly'],
  ['custom', 'Custom interval'],
];
/** Follows the paydays of an income source. Only bills funded by one can use it. */
export const PAYDAY = 'payday';
export const UNITS = [['day', 'days'], ['week', 'weeks'], ['month', 'months']];

const DAY_STEP = { weekly: 7, biweekly: 14 };

function dayStep(s) {
  if (DAY_STEP[s.freq]) return DAY_STEP[s.freq];
  if (s.freq === 'custom' && s.unit === 'day') return s.interval;
  if (s.freq === 'custom' && s.unit === 'week') return s.interval * 7;
  return 0;
}
function monthStep(s) {
  if (s.freq === 'monthly') return 1;
  if (s.freq === 'annual') return 12;
  if (s.freq === 'custom' && s.unit === 'month') return s.interval;
  return 0;
}
/** The day the user asked for. Kept apart from `start` so Jan 31 → Feb 28 → Mar 31. */
export const anchorDay = (s) => s.day || parts(s.start).day;

/** The two days of a twice-a-month schedule, 1st half first. Null for any other schedule. */
export const halfDays = (s) => (s?.freq === 'semimonthly' ? [...s.days].sort((a, b) => a - b) : null);

/** How many paydays a usual month has. Anything less often than monthly counts as one. */
export function perMonth(s) {
  const step = dayStep(s);
  return s.freq === 'semimonthly' ? 2 : step ? Math.max(1, Math.floor(30 / step)) : 1;
}

/** One canonical form per schedule, so two can be compared and unused fields never linger. */
export function normalizeSchedule(s) {
  const monthly = monthStep(s) > 0;
  return {
    freq: s.freq,
    start: s.start,
    day: monthly && isDate(s.start) ? anchorDay(s) : null,
    days: s.freq === 'semimonthly' ? [...(s.days ?? [])].sort((a, b) => a - b) : null,
    interval: s.freq === 'custom' ? s.interval : null,
    unit: s.freq === 'custom' ? s.unit : null,
    end: s.freq === 'once' ? null : s.end || null,
  };
}

export function scheduleProblem(s) {
  if (!s || typeof s !== 'object') return 'Choose a schedule.';
  if (s.freq !== PAYDAY && !FREQUENCIES.some(([key]) => key === s.freq)) return 'Choose how often this repeats.';
  if (!isDate(s.start)) return 'Enter a valid date.';
  if (s.end != null && (!isDate(s.end) || s.end < s.start)) return 'The end date must be on or after the first date.';
  if (s.day != null && !(Number.isInteger(s.day) && s.day >= 1 && s.day <= 31)) return 'The day of the month must be from 1 to 31.';
  if (s.freq === 'semimonthly') {
    const ok = Array.isArray(s.days) && s.days.length === 2 && s.days.every((d) => Number.isInteger(d) && d >= 1 && d <= 31);
    if (!ok) return 'Enter two days of the month, from 1 to 31.';
    if (Math.min(s.days[0], 28) === Math.min(s.days[1], 28)) return 'Choose two days that stay different in February, such as 15 and 30.';
  }
  if (s.freq === 'custom') {
    if (!UNITS.some(([key]) => key === s.unit)) return 'Choose days, weeks or months.';
    if (!(Number.isInteger(s.interval) && s.interval >= 1 && s.interval <= 366)) return 'The interval must be a whole number from 1 to 366.';
  }
  return null;
}

/** Every scheduled date inside [from, to], in order. */
export function scheduleDates(s, from, to) {
  const low = maxDate(from, s.start);
  const high = s.end ? minDate(to, s.end) : to;
  if (low > high) return [];
  if (s.freq === 'once') return s.start >= low && s.start <= high ? [s.start] : [];

  const dates = [];
  const step = dayStep(s);
  if (step) {
    const skip = Math.max(0, Math.ceil(diffDays(s.start, low) / step));
    for (let d = addDays(s.start, skip * step); d <= high; d = addDays(d, step)) dates.push(d);
    return dates;
  }

  const months = s.freq === 'semimonthly' ? 1 : monthStep(s);
  const days = halfDays(s) ?? [anchorDay(s)];
  const first = monthOf(s.start);
  const skip = Math.max(0, Math.floor(diffMonths(first, monthOf(low)) / months));
  for (let m = addMonths(first, skip * months); monthStart(m) <= high; m = addMonths(m, months)) {
    for (const day of days) {
      const d = dayInMonth(m, day);
      if (d >= low && d <= high) dates.push(d);
    }
  }
  return dates;
}

/** The first date a schedule produces. Its start is not always one, such as the 1st for pay on the 15th and 30th. */
export const nextScheduled = (s) => scheduleDates(s, s.start, addDays(s.start, 62))[0] ?? s.start;

/**
 * Every payday the pattern implies in a calendar month, even before the schedule's first
 * tracked date. Monthly contributions are spread over these, so joining mid-month does
 * not make a half-month's pay look like a full month's.
 */
export function patternDates(s, month) {
  if (s.freq === 'once') return monthOf(s.start) === month ? [s.start] : [];
  const step = dayStep(s);
  if (step) {
    const back = Math.ceil(Math.max(0, diffDays(monthStart(month), s.start)) / step);
    return scheduleDates({ ...s, start: addDays(s.start, -back * step), end: null }, monthStart(month), monthEnd(month));
  }
  if (s.freq === 'semimonthly' || monthStep(s) === 1) {
    return scheduleDates({ ...s, day: anchorDay(s), start: monthStart(month), end: null }, monthStart(month), monthEnd(month));
  }
  return scheduleDates({ ...s, end: null }, monthStart(month), monthEnd(month));
}

export function describeSchedule(s) {
  const until = s.end ? ` until ${formatDate(s.end)}` : '';
  switch (s.freq) {
    case PAYDAY: return `Every payment${until}`;
    case 'once': return `Once, ${formatDate(s.start)}`;
    case 'weekly': return `Every ${weekday(s.start)}${until}`;
    case 'biweekly': return `Every second ${weekday(s.start)}${until}`;
    case 'semimonthly': return `${s.days.map(ordinal).join(' and ')} of each month${until}`;
    case 'monthly': return `${ordinal(anchorDay(s))} of each month${until}`;
    case 'annual': return `Every ${MONTH_NAMES[parts(s.start).month - 1]} ${anchorDay(s)}${until}`;
    default: return `Every ${s.interval} ${s.interval === 1 ? s.unit : `${s.unit}s`}${until}`;
  }
}
