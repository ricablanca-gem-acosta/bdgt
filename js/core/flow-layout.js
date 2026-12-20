// Geometry for the Money Flow diagram, with no page code so it can be tested.
// Every band in a diagram uses one scale: its thickness is its amount times `scale`.
// Labels get a slot as tall as they measure, so they cannot overlap each other.

import { sum } from './money.js';

export const WIDE_FROM = 600; // narrower than this, the diagram runs top to bottom

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const n1 = (value) => Math.round(value * 100) / 100;
const sizeOf = (node) => node.size ?? node.amount;
const inflows = ['income', 'returned', 'shortfall'];
const exits = ['category', 'gap', 'goal', 'remaining'];
const isDirect = (link) => link.role === 'direct';

/** Label widths and sides depend only on the width, so they can be set before measuring heights. */
export function frameFor(width) {
  return width >= WIDE_FROM ? wideFrame(width) : tallFrame(width);
}

/** nodes and links from moneyFlow, plus the measured height of each label by node id. */
export function layoutFlow({ nodes, links }, frame, heights) {
  const layout = frame.wide ? layWide : layTall;
  return layout(nodes, links, frame, (node) => heights.get(node.id) ?? 0);
}

// ------------------------------------------------------- left to right

const BAR = 12;
const GAP = 4;

function wideFrame(width) {
  const left = clamp(width * 0.18, 120, 180);
  const right = clamp(width * 0.21, 140, 210);
  const start = left;
  const span = width - right - BAR - start;
  const x = [start, start + span * 0.34, start + span * 0.67, start + span];
  const widths = { income: left - 10, returned: left - 10, shortfall: left - 10, deduction: x[3] - x[1] - BAR - 20, pool: x[2] - x[1] - 14, spending: x[3] - x[2] - 14 };
  return { wide: true, width, x, labelWidth: (role) => widths[role] ?? right - 10, side: (role) => (inflows.includes(role) ? 'left' : 'right') };
}

function layWide(nodes, links, { x }, heightOf) {
  const total = Math.max(sum(nodes.filter((n) => inflows.includes(n.role)), sizeOf), sizeOf(nodes.find((n) => n.role === 'pool')));
  const scale = 300 / total;
  const of = (...roles) => nodes.filter((n) => roles.includes(n.role));
  const placed = new Map();
  const put = (node, column, y, labelAt) => {
    const h = sizeOf(node) * scale;
    placed.set(node.id, { node, x: x[column], y, w: BAR, h, label: labelAt(y, h) });
  };
  const beside = (column, side) => (node) => (y, h) => ({ x: side === 'left' ? x[column] - 8 : x[column] + BAR + 8, y: y + h / 2 - heightOf(node) / 2 });
  const above = (column) => (node) => (y) => ({ x: x[column], y: y - heightOf(node) - 6 });
  /** Stack nodes down a column, each centred in a slot big enough for its bar and its label. */
  const stack = (list, column, top, labelOf) => {
    let y = top;
    for (const node of list) {
      const h = sizeOf(node) * scale;
      const slot = Math.max(h, heightOf(node));
      put(node, column, y + (slot - h) / 2, labelOf(node));
      y += slot + GAP;
    }
    return list.length ? y - GAP : top;
  };

  // Deductions leave first, so they sit above the pool where no other band passes.
  const deductionsEnd = stack(of('deduction'), 1, 0, beside(1, 'right'));
  const captions = Math.max(...of('pool', 'spending').map(heightOf)) + 6;
  const under = deductionsEnd ? deductionsEnd + 18 : 0;
  // Direct expenses pass between the deductions and the pool, straight to the last column.
  const directs = links.filter(isDirect);
  const directSize = sum(directs, (l) => l.amount) * scale;
  const top = under + (directs.length ? directSize + 10 : 0) + captions;
  const [pool] = of('pool');
  put(pool, 1, top, above(1)(pool));
  const poolEnd = top + sizeOf(pool) * scale;
  for (const spending of of('spending')) put(spending, 2, top, above(2)(spending));
  const exitsEnd = stack(of(...exits), 3, directs.length ? under : top, beside(3, 'right'));
  const incomeHeight = stack(of(...inflows), 0, 0, beside(0, 'left'));
  const incomeTop = Math.max(0, (poolEnd - incomeHeight) / 2);
  stack(of(...inflows), 0, incomeTop, beside(0, 'left'));

  // Bands leave and arrive in the same order as the nodes, so they cross as little as possible.
  const left = new Map();
  const arrive = new Map();
  const next = (ends, id, size) => { const y = ends.get(id) ?? placed.get(id).y; ends.set(id, y + size); return y; };
  let passed = top + sum(of('spending'), sizeOf) * scale;
  let passAt = under;
  const bands = links.map((link) => {
    const size = link.amount * scale;
    const from = placed.get(link.from);
    const to = placed.get(link.to);
    const y0 = next(left, link.from, size);
    const y1 = next(arrive, link.to, size);
    const points = [[from.x + BAR, y0], [to.x, y1]];
    if (isDirect(link)) {
      points.splice(1, 0, [x[1], passAt], [x[2] + BAR, passAt]);
      passAt += size;
    } else if (link.from === 'pool' && link.to !== 'spending') {
      // Pass below the spending node on the way to the last column.
      const middle = Math.max(passed + 10, y0 + (y1 - y0) * 0.5);
      passed = middle + size;
      points.splice(1, 0, [x[2] + BAR / 2, middle]);
    }
    return { link, size, d: ribbon(points, size) };
  });
  return { scale, height: Math.ceil(Math.max(poolEnd, exitsEnd, incomeTop + incomeHeight)), nodes: placed, bands };
}

function ribbon(points, size) {
  const curve = (list, offset) => list.slice(1).map(([px, py], i) => {
    const [qx, qy] = list[i];
    const mid = n1((px + qx) / 2);
    return `C${mid} ${n1(qy + offset)} ${mid} ${n1(py + offset)} ${n1(px)} ${n1(py + offset)}`;
  }).join('');
  const back = [...points].reverse();
  return `M${n1(points[0][0])} ${n1(points[0][1])}${curve(points, 0)}L${n1(back[0][0])} ${n1(back[0][1] + size)}${curve(back, size)}Z`;
}

// ------------------------------------------------------- top to bottom

// One trunk runs down the left. Money joins it from the rows above the pool
// and peels off into the rows below, so every row keeps a full-size label.
const STUB = 6;
const TURN = 10;
const ROW_GAP = 8;
const GROUP_GAP = 24;

function tallFrame(width) {
  const trunk = clamp(width * 0.34, 76, 150);
  const stub = trunk + 26;
  const label = stub + STUB + 8;
  return { wide: false, width, trunk, stub, label, labelWidth: () => width - label, side: () => 'right' };
}

function layTall(nodes, links, { trunk, stub, label }, heightOf) {
  const of = (...roles) => nodes.filter((n) => roles.includes(n.role));
  const [pool] = of('pool');
  const directs = links.filter(isDirect);
  // Direct expenses run down beside the pool. Without any, that space is free to reuse.
  const passing = sum(directs, (l) => l.amount);
  const kept = passing ? sizeOf(pool) + passing : sum(of('income'), (n) => n.net);
  const scale = trunk / Math.max(kept + sum(of('deduction'), sizeOf), sizeOf(pool));
  const placed = new Map();
  let y = 0;
  const row = (node) => {
    const h = sizeOf(node) * scale;
    const slot = Math.max(h, heightOf(node));
    placed.set(node.id, { node, x: stub, y: y + (slot - h) / 2, w: STUB, h, label: { x: label, y: y + (slot - heightOf(node)) / 2 } });
    y += slot + ROW_GAP + (h > heightOf(node) ? TURN : 0);
  };
  const bar = (node, x0) => {
    const slot = Math.max(STUB, heightOf(node));
    placed.set(node.id, { node, x: x0, y: y + (slot - STUB) / 2, w: sizeOf(node) * scale, h: STUB, label: { x: label, y: y + (slot - heightOf(node)) / 2 } });
    y += slot + ROW_GAP;
  };
  const groups = [of('income'), of('deduction'), of('returned', 'shortfall')];
  for (const group of groups) {
    group.forEach(row);
    if (group.length) y += GROUP_GAP - ROW_GAP;
  }
  const saved = sum(of('gap', 'goal', 'remaining'), sizeOf) * scale;
  bar(pool, 0);
  of('spending').forEach((node) => bar(node, saved));
  y += GROUP_GAP - ROW_GAP;
  of(...exits).forEach(row);

  // Lanes across the trunk. Money for the pool is on the left, then direct expenses; deductions are on the right, first one
  // outermost, so each can peel off without crossing the ones that leave later.
  const incoming = new Map();
  let lane = 0;
  for (const link of links.filter((l) => l.to === 'pool')) { incoming.set(link, lane); lane += link.amount * scale; }
  // Like the rest, the first direct expense is outermost, because it leaves first.
  lane = kept * scale;
  for (const link of directs) { lane -= link.amount * scale; incoming.set(link, lane); }
  lane = kept * scale;
  for (const node of of('deduction').reverse()) {
    for (const link of links.filter((l) => l.to === node.id)) { incoming.set(link, lane); lane += link.amount * scale; }
  }
  const outgoing = new Map();
  lane = sizeOf(pool) * scale;
  const exitLinks = links.filter((l) => l.from === 'spending' || (l.from === 'pool' && l.to !== 'spending'));
  for (const link of [...exitLinks.filter((l) => l.from === 'spending'), ...exitLinks.filter((l) => l.from === 'pool')]) { lane -= link.amount * scale; outgoing.set(link, lane); }

  // Where each band meets its row: the lane furthest left takes the outside of the turn.
  const meet = (list, at, order) => {
    const spots = new Map();
    const used = new Map();
    for (const link of [...list].sort((a, b) => order * (at.get(a) - at.get(b)))) {
      const id = order > 0 ? link.from : link.to;
      const start = used.get(id) ?? placed.get(id).y;
      spots.set(link, start);
      used.set(id, start + link.amount * scale);
    }
    return spots;
  };
  const enters = meet([...incoming.keys()], incoming, 1);
  const leaves = meet([...links.filter((l) => placed.get(l.to).node.role === 'deduction'), ...directs, ...exitLinks], new Map([...incoming, ...outgoing]), -1);

  const poolBar = placed.get('pool');
  const spendingBar = placed.get('spending');
  const bands = links.map((link) => {
    const size = link.amount * scale;
    if (link.to === 'spending') return { link, size, d: column(saved, size, poolBar.y + STUB, spendingBar.y) };
    const from = incoming.has(link) ? { row: enters.get(link) } : { bar: (link.from === 'pool' ? poolBar : spendingBar).y + STUB };
    const to = leaves.has(link) ? { row: leaves.get(link) } : { bar: poolBar.y };
    return { link, size, d: turn(incoming.get(link) ?? outgoing.get(link), size, stub, from, to) };
  });
  return { scale, height: Math.ceil(Math.max(...[...placed.values()].map((p) => Math.max(p.y + p.h, p.label.y + heightOf(p.node))))), nodes: placed, bands };
}

const column = (x, size, y0, y1) => `M${n1(x)} ${n1(y0)}H${n1(x + size)}V${n1(y1)}H${n1(x)}Z`;

/** A band that turns between a lane and a row. Both edges share a centre, so its width never changes. */
function turn(lane, size, edge, from, to) {
  const [x0, x1, inner, outer] = [n1(lane), n1(lane + size), TURN, n1(TURN + size)];
  const start = 'row' in from
    ? { out: `M${n1(edge)} ${n1(from.row)}H${n1(x1 + inner)}A${outer} ${outer} 0 0 0 ${x0} ${n1(from.row + outer)}`, back: `V${n1(from.row + size + inner)}A${inner} ${inner} 0 0 1 ${n1(x1 + inner)} ${n1(from.row + size)}H${n1(edge)}Z` }
    : { out: `M${x0} ${n1(from.bar)}`, back: `V${n1(from.bar)}Z` };
  const end = 'row' in to
    ? `V${n1(to.row - inner)}A${outer} ${outer} 0 0 0 ${n1(x1 + inner)} ${n1(to.row + size)}H${n1(edge)}V${n1(to.row)}H${n1(x1 + inner)}A${inner} ${inner} 0 0 1 ${x1} ${n1(to.row - inner)}`
    : `V${n1(to.bar)}H${x1}`;
  return start.out + end + start.back;
}
