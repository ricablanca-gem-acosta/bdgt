// Money is always an integer number of centavos. Nothing in BDGT stores pesos as a float.

export const MAX_AMOUNT = 99_999_999_999_99; // ₱99,999,999,999.99

export function isAmount(value, { min = 0 } = {}) {
  return Number.isSafeInteger(value) && value >= min && Math.abs(value) <= MAX_AMOUNT;
}

/**
 * Parse what a person typed into centavos. Returns null when it is not a valid amount.
 * Works on the digits themselves, so "0.29" can never become 28 centavos.
 */
export function parseAmount(text, { allowNegative = false } = {}) {
  const cleaned = String(text ?? '').replace(/[₱,\s]/g, '').replace(/^PHP/i, '').replace(/^−/, '-');
  const match = /^(-?)(\d*)(?:\.(\d{0,2}))?$/.exec(cleaned);
  if (!match || (match[2] === '' && !match[3])) return null;
  if (match[1] && !allowNegative) return null;
  const digits = `${match[2] || '0'}${(match[3] || '').padEnd(2, '0')}`;
  if (digits.replace(/^0+/, '').length > 13) return null;
  const centavos = Number(digits);
  return match[1] && centavos ? -centavos : centavos;
}

function group(whole) {
  return String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** ₱1,234.50, with a true minus sign in front for negatives. */
export function formatMoney(centavos, { plus = false } = {}) {
  const abs = Math.abs(centavos);
  const body = `₱${group(Math.trunc(abs / 100))}.${String(abs % 100).padStart(2, '0')}`;
  if (centavos < 0) return `−${body}`;
  return plus && centavos > 0 ? `+${body}` : body;
}

/** Plain text for putting an amount back into an input. */
export function amountToInput(centavos) {
  if (centavos === null || centavos === undefined) return '';
  const abs = Math.abs(centavos);
  const cents = abs % 100;
  const text = `${Math.trunc(abs / 100)}${cents ? `.${String(cents).padStart(2, '0')}` : ''}`;
  return centavos < 0 ? `-${text}` : text;
}

/** value × numerator ÷ denominator, rounded half away from zero, without floating point. */
export function mulDiv(value, numerator, denominator) {
  const product = BigInt(value) * BigInt(numerator);
  const divisor = BigInt(denominator);
  const negative = product < 0n;
  const abs = negative ? -product : product;
  const rounded = Number((abs * 2n + divisor) / (divisor * 2n));
  return negative && rounded ? -rounded : rounded;
}

/** Percentages are stored as basis points: 2.5% is 250. */
export const percentOf = (centavos, basisPoints) => mulDiv(centavos, basisPoints, 10_000);

export function parsePercent(text) {
  const match = /^(\d{1,3})(?:\.(\d{0,2}))?$/.exec(String(text ?? '').replace(/[%\s]/g, ''));
  if (!match) return null;
  const basisPoints = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
  return basisPoints <= 10_000 ? basisPoints : null;
}

export function formatPercent(basisPoints) {
  return `${(basisPoints / 100).toFixed(2).replace(/\.?0+$/, '')}%`;
}

/** An amount as a percentage of a total, to one decimal. Empty when there is no total to compare with. */
export function formatShare(part, total) {
  if (total <= 0) return '';
  const tenths = mulDiv(part, 1000, total);
  return tenths === 0 && part > 0 ? 'under 0.1%' : `${tenths / 10}%`;
}

/** Split an amount into equal shares; leftover centavos go to the last share. */
export function shareOf(total, count, index) {
  const base = Math.trunc(total / count);
  return index === count - 1 ? total - base * (count - 1) : base;
}

export const sum = (list, pick = (x) => x) => list.reduce((total, item) => total + pick(item), 0);
