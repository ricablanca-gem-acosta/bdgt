// A tiny test runner with no dependencies. It runs in any browser (tests/index.html)
// and on the command line (tests/run.sh).
const suites = [];
let current = null;

export function describe(name, body) {
  current = { name, tests: [] };
  suites.push(current);
  body();
}
export const test = (name, body) => current.tests.push({ name, body });

const show = (v) => (v === undefined ? 'undefined' : JSON.stringify(v));
export function equal(actual, expected, note = '') {
  if (show(actual) !== show(expected)) throw new Error(`${note ? `${note}: ` : ''}expected ${show(expected)}, got ${show(actual)}`);
}
export function ok(value, note = 'expected a truthy value') {
  if (!value) throw new Error(note);
}
export function throws(body, pattern) {
  try {
    body();
  } catch (error) {
    if (pattern && !pattern.test(error.message)) throw new Error(`unexpected message: ${error.message}`);
    return;
  }
  throw new Error('expected an error');
}

export function runAll(report) {
  let passed = 0;
  let failed = 0;
  for (const suite of suites) {
    for (const t of suite.tests) {
      try {
        t.body();
        passed++;
        report(true, suite.name, t.name);
      } catch (error) {
        failed++;
        report(false, suite.name, t.name, error);
      }
    }
  }
  return { passed, failed };
}
