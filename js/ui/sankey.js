// The Money Flow diagram. Bands are SVG; labels are real buttons laid over it, so they wrap,
// scale with the text size and work from the keyboard.

import { formatMoney } from '../core/money.js';
import { frameFor, layoutFlow } from '../core/flow-layout.js';
import { h, icon, svg } from './dom.js';

const COLOURS = { income: 'income', deduction: 'deductions', returned: 'goals', shortfall: 'shortfall', pool: 'pool', direct: 'spending', spending: 'spending', category: 'spending', gap: 'gap', goal: 'goals', remaining: 'remaining' };
const KEYS = [['income', 'Income'], ['deductions', 'Deductions'], ['spending', 'Spending'], ['goals', 'Goals'], ['remaining', 'Remaining'], ['shortfall', 'Shortfall'], ['gap', 'Not covered']];

// A change elsewhere rebuilds the page. Holding the last height keeps the scroll position steady.
let lastHeight = 0;

export function flowDiagram(flow, { label, selected, onSelect }) {
  const plot = h('div', { class: 'sankey-plot', role: 'group', 'aria-label': label });
  const picture = svg('svg', { 'aria-hidden': 'true', focusable: 'false' });
  const tip = h('div', { class: 'chart-tip sankey-tip', hidden: true });
  const labels = new Map(flow.nodes.map((node) => [node.id, nodeLabel(node)]));
  const bandShapes = new Map();
  let frame = null;
  let layout = null;

  function nodeLabel(node) {
    const open = node.entries ? selected === node.id : null;
    const spoken = [`${node.name}, ${formatMoney(node.amount)}`, node.share, ...(node.details.length ? node.details.map((d) => `${d.name} ${formatMoney(d.amount)}`) : [node.note])].filter(Boolean).join('. ');
    return h('button', {
      type: 'button', class: `sankey-label as-${node.role}`, fk: `flow-${node.id}`, 'aria-label': spoken,
      'aria-expanded': open === null ? null : String(open), 'aria-controls': open ? 'flow-entries' : null,
      onfocus: (e) => e.target.matches(':focus-visible') && showNode(node),
      onblur: hide,
      onpointerenter: (e) => e.pointerType === 'mouse' && showNode(node),
      onpointerleave: (e) => e.pointerType === 'mouse' && hide(),
      onclick: () => (open === null ? showNode(node) : onSelect(node)),
    },
      h('span', { class: 'sankey-name' }, ['shortfall', 'gap'].includes(node.role) && icon('alert', 'icon small'), node.name),
      h('span', { class: 'sankey-amount' }, formatMoney(node.amount)),
      node.note && h('span', { class: 'sankey-note' }, node.note));
  }

  function draw(width) {
    frame = frameFor(width);
    plot.classList.toggle('wide', frame.wide);
    for (const { id, role } of flow.nodes) labels.get(id).style.width = `${frame.labelWidth(role)}px`;
    const heights = new Map(flow.nodes.map(({ id }) => [id, labels.get(id).offsetHeight]));
    layout = layoutFlow(flow, frame, heights);
    lastHeight = layout.height;
    plot.style.minHeight = '';
    plot.style.height = `${layout.height}px`;
    for (const { id, role } of flow.nodes) {
      const at = layout.nodes.get(id).label;
      const node = labels.get(id);
      node.classList.toggle('before', frame.side(role) === 'left');
      node.style.left = `${frame.side(role) === 'left' ? at.x - frame.labelWidth(role) : at.x}px`;
      node.style.top = `${at.y}px`;
    }
    bandShapes.clear();
    picture.replaceChildren(
      svg('defs', {}, svg('pattern', { id: 'sankey-hatch', width: 8, height: 8, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, svg('rect', { class: 'hatch', width: 4, height: 8 }))),
      ...layout.bands.map(({ link, d, size }) => {
        // Under a pixel a band would vanish, so it gets a hairline. Every other width is exact.
        const shape = svg('path', { class: `band flow-${COLOURS[link.role]} ${size < 1 ? 'hair' : ''}`, d });
        shape.addEventListener('pointermove', (e) => e.pointerType === 'mouse' && showBand(link, e));
        shape.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && hide());
        shape.addEventListener('click', (e) => showBand(link, e));
        bandShapes.set(link, shape);
        return shape;
      }),
      ...[...layout.nodes.values()].map((p) => svg('rect', { class: `node flow-${COLOURS[p.node.role]}`, x: p.x, y: p.y, width: Math.max(p.w, 1.5), height: Math.max(p.h, 1.5), rx: Math.min(2, p.w / 2, p.h / 2) })));
    // A redraw while someone is on a label by keyboard keeps its tooltip.
    hide();
    const focused = flow.nodes.find(({ id }) => labels.get(id).matches(':focus-visible'));
    if (focused) showNode(focused);
  }

  function emphasise(test) {
    for (const [link, shape] of bandShapes) shape.classList.toggle('faded', !test(link));
  }
  function show(title, amount, share, details) {
    tip.replaceChildren(
      h('p', { class: 'tip-title' }, title),
      h('p', {}, h('strong', {}, formatMoney(amount)), share && ` · ${share}`),
      ...details.map((d) => h('p', { class: 'tip-detail' }, `${d.name} ${formatMoney(d.amount)}${d.share ? ` · ${d.share}` : ''}`)));
    tip.hidden = false;
  }
  function place(x, y) {
    tip.style.left = `${Math.max(0, Math.min(x, plot.clientWidth - tip.offsetWidth))}px`;
    tip.style.top = `${y}px`;
  }
  function showNode(node) {
    if (!layout) return;
    show(node.name, node.amount, node.share, node.details);
    emphasise((link) => link.from === node.id || link.to === node.id);
    const box = labels.get(node.id);
    place(box.offsetLeft, box.offsetTop >= tip.offsetHeight + 6 ? box.offsetTop - tip.offsetHeight - 6 : box.offsetTop + box.offsetHeight + 6);
  }
  function showBand(link, event) {
    const box = plot.getBoundingClientRect();
    show(link.name, link.amount, link.share, []);
    emphasise((other) => other === link);
    const y = event.clientY - box.top;
    place(event.clientX - box.left + 14, y > tip.offsetHeight + 14 ? y - tip.offsetHeight - 14 : y + 18);
  }
  function hide() {
    tip.hidden = true;
    emphasise(() => true);
  }

  plot.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  plot.addEventListener('click', (e) => { if (e.target === plot || e.target === picture) hide(); });
  plot.append(picture, ...labels.values(), tip);
  if (lastHeight) plot.style.minHeight = `${lastHeight}px`;
  let width = 0;
  new ResizeObserver(([entry]) => {
    const now = Math.floor(entry.contentRect.width);
    if (now && now !== width) { width = now; draw(width); }
  }).observe(plot);

  const used = new Set(flow.nodes.map((n) => COLOURS[n.role]));
  // Both kinds of missing money are drawn the same way, so they share a key.
  const keys = KEYS.filter(([key]) => used.has(key));
  const missing = keys.filter(([key]) => ['shortfall', 'gap'].includes(key));
  if (missing.length > 1) keys.splice(-2, 2, ['shortfall', missing.map(([, name]) => name).join(', ').replace(', N', ', n')]);
  return h('figure', { class: 'sankey' },
    h('figcaption', { class: 'legend' }, keys.map(([key, name]) => h('span', {}, h('span', { class: `key block flow-${key}` }), name))),
    plot);
}
