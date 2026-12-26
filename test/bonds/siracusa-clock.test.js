import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { resetData } from '../../server/data.js';
import { FIXED_STEP } from '../../server/sim/constants.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { readers, close } from '../helpers/bondReaders.js';

after(() => { setGameData(null); resetData(); });
const speed = u => u.findBuff('bond:siracusa');
const hidden = u => u.findBuff('bond:siracusa:stealth');

function field({ count = 6, ...opts } = {}) {
  const players = [{ playerId: 'p1', seat: 0, side: 'L', bonds: {
    siracusaShip: { count, active: true, tier: count >= 6 ? 2 : 1, layers: 11 },
  }, units: [1, 2].map(uid => ({ uid, row: 10, col: 2 + uid, chessId: 'chess_char_1_18_a', skillIndex: 1 })) }];
  return readers('siracusaShip', { players, ...opts });
}

test('each opening Siracusa buff ages with its own holder and stealth expires with the parent', () => {
  const { b, a, v, step, add } = field();
  for (const [u, count] of [[a, 73], [v, 68]]) {
    close(u.s.aspd, 133.8);
    close(speed(u).duration, 36.4);
    close(speed(u).timeLeft, 36.4 - count * FIXED_STEP);
    close(hidden(u).timeLeft, speed(u).timeLeft);
  }
  add(10);
  step(1092 - 73);
  close(a.s.aspd, 133.8);
  assert.ok(a.s.flags.stealth);
  step();
  assert.ok(!speed(a) && !hidden(a) && !a.s.flags.stealth);
  step(4);
  assert.ok(speed(v) && v.s.flags.stealth);
  step();
  assert.ok(!speed(v) && !hidden(v));
  assert.equal(b.errorCount, 0);
});

test('a five-member holder has no stealth and redeploys with the latest layers and full duration', () => {
  const { a, b, step, add } = field({ count: 5 });
  assert.ok(speed(a) && !hidden(a));
  assert.ok(a.skill.activate('test', { free: true }));
  add(5);
  step(10);
  close(a.s.aspd, 133.8);
  b.retreat(a);
  assert.ok(!speed(a));
  step(10);
  assert.ok(b.redeploy(a, { free: true }));
  close(a.s.aspd, 137.8);
  close(speed(a).timeLeft, 38.4);
  assert.ok(!hidden(a));
  step();
  close(speed(a).timeLeft, 38.4 - FIXED_STEP);
  assert.equal(b.errorCount, 0);
});

test('other boards preserve full duration at battle start', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_single_18' }]) {
    const { a } = field(opts);
    close(speed(a).timeLeft, 36.4);
    close(hidden(a).timeLeft, 36.4);
  }
});
