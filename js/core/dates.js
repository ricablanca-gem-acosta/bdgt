// Dates are local calendar days written as 'YYYY-MM-DD', and months as 'YYYY-MM'.
// Arithmetic goes through UTC so a daylight-saving change can never shift a day.

const DAY = 86_400_000;
const pad = (n, width = 2) => String(n).padStart(width, '0');

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function makeDate(year, month, day) {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

export function parts(date) {
  return { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)), day: Number(date.slice(8, 10)) };
}

export function todayKey(now = new Date()) {
  return makeDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const { year, month, day } = parts(value);
  return year >= 1900 && year <= 2200 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function isMonth(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}$/.test(value) && isDate(`${value}-01`);
}

const toSerial = (date) => {
  const { year, month, day } = parts(date);
  return Date.UTC(year, month - 1, day) / DAY;
};
const fromSerial = (serial) => {
  const d = new Date(serial * DAY);
  return makeDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
};

export const addDays = (date, days) => fromSerial(toSerial(date) + days);
export const diffDays = (from, to) => toSerial(to) - toSerial(from);

export const monthOf = (date) => date.slice(0, 7);
export const monthStart = (month) => `${month}-01`;
export function monthEnd(month) {
  const { year, month: m } = parts(`${month}-01`);
  return makeDate(year, m, daysInMonth(year, m));
}

const monthIndex = (month) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
export function addMonths(month, count) {
  const index = monthIndex(month) + count;
  return `${pad(Math.floor(index / 12), 4)}-${pad((index % 12) + 1)}`;
}
export const diffMonths = (from, to) => monthIndex(to) - monthIndex(from);

/** The given day in a month, or the month's last day when it has no such day. */
export function dayInMonth(month, day) {
  const { year, month: m } = parts(`${month}-01`);
  return makeDate(year, m, Math.min(day, daysInMonth(year, m)));
}

export const minDate = (a, b) => (a < b ? a : b);
export const maxDate = (a, b) => (a > b ? a : b);

export function formatDate(date, { year = true } = {}) {
  const p = parts(date);
  const text = `${MONTH_NAMES[p.month - 1].slice(0, 3)} ${p.day}`;
  return year ? `${text}, ${p.year}` : text;
}

export function formatMonth(month, { short = false } = {}) {
  const p = parts(`${month}-01`);
  const name = MONTH_NAMES[p.month - 1];
  return `${short ? name.slice(0, 3) : name} ${p.year}`;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const weekday = (date) => WEEKDAYS[(((toSerial(date) + 4) % 7) + 7) % 7];

export function formatDay(date, today) {
  const gap = diffDays(today, date);
  if (gap === 0) return 'Today';
  if (gap === -1) return 'Yesterday';
  return `${weekday(date).slice(0, 3)}, ${formatDate(date, { year: date.slice(0, 4) !== today.slice(0, 4) })}`;
}

export function timeUntil(date, today) {
  const gap = diffDays(today, date);
  if (gap === 0) return 'due today';
  if (gap === 1) return 'due tomorrow';
  if (gap > 1) return `due in ${gap} days`;
  return gap === -1 ? '1 day late' : `${-gap} days late`;
}

export function ordinal(day) {
  const tail = day % 100;
  if (tail >= 11 && tail <= 13) return `${day}th`;
  return `${day}${['th', 'st', 'nd', 'rd'][day % 10] ?? 'th'}`;
}
