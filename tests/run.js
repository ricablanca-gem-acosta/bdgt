import { runAll } from './harness.js';
import './core.test.js';
import './household.test.js';
import './funding.test.js';
import './flow.test.js';
import './portability.test.js';
import './advice.test.js';
import './deposits.test.js';

const out = (line) => (typeof print === 'function' && typeof document === 'undefined' ? print(line) : console.log(line));
export const result = runAll((ok, suite, name, error) => {
  if (!ok) out(`FAIL  ${suite}: ${name}\n      ${error.message}\n${String(error.stack).split('\n').slice(0, 6).map((l) => `        ${l}`).join('\n')}`);
});
out(`${result.passed} passed, ${result.failed} failed`);
