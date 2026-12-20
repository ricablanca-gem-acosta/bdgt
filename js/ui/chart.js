// Line chart of closing funds by month. The table under it carries the same numbers.

import { formatMonth } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { h, svg } from './dom.js';

const HEIGHT = 260;
const PAD = { top: 16, right: 16, bottom: 28, left: 56 };

function niceStep(range, count) {
  const rough = range / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 2.5, 5, 10].map((m) => m * power).find((step) => step >= rough);
}
function ticks(low, high) {
  const step = Math.max(100, niceStep(high - low || 100_00, 4));
  const list = [];
  for (let t = Math.floor(low / step) * step; t < high + step; t += step) list.push(Math.round(t));
  return list;
}
export function compactPesos(centavos) {
  const abs = Math.abs(centavos) / 100;
  const [div, unit] = abs >= 1e6 ? [1e6, 'M'] : abs >= 1e3 ? [1e3, 'K'] : [1, ''];
  return `${centavos < 0 ? '−' : ''}₱${Number((abs / div).toFixed(2))}${unit}`;
}

/** series: [{ name, kind: 'baseline' | 'scenario', values }] with one value per month. */
export function fundsChart({ months, series, label }) {
  const plot = h('div', { class: 'chart-plot', tabindex: 0, role: 'img', 'aria-label': label, fk: 'funds-chart' });
  const tip = h('div', { class: 'chart-tip', hidden: true });
  let active = null;
  let width = 0;

  const all = series.flatMap((s) => s.values).concat(0);
  const marks = ticks(Math.min(...all), Math.max(...all));
  const [low, high] = [marks[0], marks.at(-1)];
  const x = (i) => PAD.left + (months.length === 1 ? 0.5 : i / (months.length - 1)) * (width - PAD.left - PAD.right);
  const y = (v) => PAD.top + (1 - (v - low) / (high - low)) * (HEIGHT - PAD.top - PAD.bottom);

  function draw() {
    const every = Math.ceil(months.length / Math.max(2, Math.floor((width - PAD.left - PAD.right) / 64)));
    const crosshair = active !== null && svg('line', { class: 'crosshair', x1: x(active), x2: x(active), y1: PAD.top, y2: HEIGHT - PAD.bottom });
    const picture = svg('svg', { width, height: HEIGHT, viewBox: `0 0 ${width} ${HEIGHT}`, 'aria-hidden': 'true' },
      marks.map((t) => [
        svg('line', { class: t === 0 ? 'zero' : 'grid', x1: PAD.left, x2: width - PAD.right, y1: y(t), y2: y(t) }),
        svg('text', { class: 'tick', x: PAD.left - 8, y: y(t) + 4, 'text-anchor': 'end' }, compactPesos(t)),
      ]),
      months.map((m, i) => i % every === 0 && svg('text', { class: 'tick', x: x(i), y: HEIGHT - 8, 'text-anchor': i === 0 ? 'start' : i === months.length - 1 ? 'end' : 'middle' },
        m.endsWith('-01') || i === 0 ? `${formatMonth(m, { short: true }).slice(0, 3)} ’${m.slice(2, 4)}` : formatMonth(m, { short: true }).slice(0, 3))),
      crosshair,
      series.map((s) => [
        svg('path', { class: `line ${s.kind}`, d: s.values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('') }),
        svg('circle', { class: `dot ${s.kind}`, cx: x(active ?? months.length - 1), cy: y(s.values[active ?? months.length - 1]), r: 5 }),
      ]));
    plot.replaceChildren(picture, tip);
    tip.hidden = active === null;
    if (active === null) return;
    tip.replaceChildren(h('p', { class: 'tip-title' }, formatMonth(months[active])),
      ...series.map((s) => h('p', {}, h('span', { class: `key ${s.kind}` }), h('strong', {}, formatMoney(s.values[active])), ` ${s.name}`)));
    const left = x(active);
    tip.style.left = `${left > width / 2 ? left - tip.offsetWidth - 12 : left + 12}px`;
  }
  const show = (i) => { active = i; draw(); };
  plot.addEventListener('pointermove', (e) => {
    const at = (e.clientX - plot.getBoundingClientRect().left - PAD.left) / (width - PAD.left - PAD.right);
    show(Math.max(0, Math.min(months.length - 1, Math.round(at * (months.length - 1)))));
  });
  plot.addEventListener('pointerleave', () => show(null));
  plot.addEventListener('blur', () => show(null));
  plot.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    show(active === null ? (step > 0 ? 0 : months.length - 1) : Math.max(0, Math.min(months.length - 1, active + step)));
  });
  new ResizeObserver(([entry]) => {
    const next = Math.round(entry.contentRect.width);
    if (next && next !== width) { width = next; draw(); }
  }).observe(plot);

  return h('figure', { class: 'chart' },
    series.length > 1 && h('figcaption', { class: 'legend' }, series.map((s) => h('span', {}, h('span', { class: `key ${s.kind}` }), s.name))),
    plot);
}
