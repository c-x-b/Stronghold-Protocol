import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';
import { DataSource } from '../../server/sim/simdata.js';

function field(charges = 1) {
  const guard = chessRec({ id: 'guard', skill: { initSp: 4, spCost: 10, duration: 0, maxChargeTime: charges,
    trigger: { rule: 'NEVER' } } });
  const data = new DataSource({ config: { version: { id: 'act3autochess@V3_1_1' } }, chess: { guard } });
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 4, autoFinish: false, hooks: [],
    units: [{ uid: 1, chessId: 'guard', row: 10, col: 3 }] });
  h.b.start();
  const u = h.unit(1), sk = u.skill;
  sk.reset(); // eliminate preparation time from the measured interval
  assert.equal(sk.spTotal, 4);
  return { ...h, u, sk };
}

test('a native rate change keeps seconds, including non-integral Q32 reciprocal periods', () => {
  // The reciprocal periods rounded to nearest, with the first granting update counted from reset.
  for (const [rate, period, update] of [[0.5, 8589934592, 60], [1.25, 3435973837, 24],
    [1.5, 2863311531, 20], [2, 2147483648, 15], [2.5, 1717986918, 12]]) {
    const { b, u, sk, step } = field();
    step(9);
    b.addBuff(u, { key: 'speed', mods: { spRecoveryMul: rate } });
    assert.equal(sk.spTotal, 4);
    assert.equal(sk.spProgress, 1 - (period - 9 * 143165440) / period);
    step(update - 10);
    assert.equal(sk.spTotal, 4);
    step();
    assert.equal(sk.spTotal, 5);
    step();
    assert.equal(sk.spTotal, 5);
    assert.equal(sk.spProgress, 1 - (2 * period - (update + 1) * 143165440) / period);
    assert.equal(b.errorCount, 0);
  }
});
