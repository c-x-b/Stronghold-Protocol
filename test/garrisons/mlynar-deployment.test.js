import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { FIXED_STEP } from '../../server/sim/constants.js';
import { makeBattle } from '../helpers/battleHarness.js';

const raw = getVersionData('act3autochess@V3_1_1');
after(() => { setGameData(null); resetData(); });
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' vs ' + b);
const key = 'kazimierzShip';

function field({ grade = 'a', layers = 37, version = raw.config.version.id, ...opts } = {}) {
  const data = { ...raw, config: { ...raw.config, version: { id: version } } };
  setGameData(data);
  const chessId = 'chess_char_4_13_' + grade;
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 9, autoFinish: false, timeLimit: 120,
    units: [{ uid: 1, chessId, row: 10, col: 5, skillIndex: 2 }],
    bonds: { [key]: { active: true, count: 3, layers } }, ...opts });
  const { b } = h;
  b.start();
  assert.equal(b.errorCount, 0);
  const u = h.unit(1);
  const buff = (op = u) => op.findBuff('gar:garrison_71_' + grade);
  const add = n => b.addLayers('p1', key, n);
  return { ...h, u, buff, add, chessId };
}

test('Mlynar reads both flat additions once, even if live layers later drop or cross several thresholds', () => {
  for (const grade of ['a', 'b']) {
    const { b, buff, add, step, invariants } = field({ grade });
    const held = buff();
    assert.deepEqual(held.mods, grade === 'a' ? { atkFlat: 70, hpFlat: 350 } : { atkFlat: 140, hpFlat: 700 });
    for (const n of [7, 8]) {
      assert.equal(add(n), n);
      step(2);
      assert.equal(buff(), held);
    }
    b.getPlayer('p1').bonds[key].layers = 0;
    b.emit('bondLayersChanged', { playerId: 'p1', bondId: key });
    step(2);
    assert.equal(buff(), held);
    invariants();
  }
});

test('a fresh life and a same-tick bench arrival see only the layers present when they attach', () => {
  const { b, u, buff, add, chessId, step } = field({ layers: 4 });
  assert.equal(buff(), null);
  add(1);
  step(2);
  assert.equal(buff(), null);
  const first = b.spawnOperator('p1', chessId, 10, 6, { uid: 2 });
  add(4);
  b.kill(u);
  assert.ok(b.redeploy(u, { free: true }));
  add(1);
  const last = b.spawnOperator('p1', chessId, 10, 7, { uid: 3 });
  step(2);
  assert.deepEqual([buff(first).mods.atkFlat, buff().mods.atkFlat, buff(last).mods.atkFlat], [10, 10, 20]);
  close(buff().timeLeft, 100 - 2 * FIXED_STEP);
  assert.equal(b.errorCount, 0);
});

test('cultivated base is already rounded when the flat bonus is added, while Kazimierz keeps its own pulses', () => {
  const { b, u, buff, step } = field({
    units: [{ uid: 1, chessId: 'chess_char_4_13_a', row: 10, col: 5, cultivate: 3 }],
  });
  assert.equal(u.base.atk, 359);
  close(u.trait.ramp, 0.10); // Two personal one-second pulses during preparation.
  close(u.s.atk, (359 + 70) * (1 + 0.2 + 0.10));
  b.spawnOperator('p1', 'chess_char_1_02_a', 10, 6, { uid: 2 });
  step(2);
  close(u.findBuff('bond:kazimierz').mods.atkPct, 0.4);
  assert.equal(buff().mods.atkFlat, 70);
});

test('the original 100 s duration includes preparation, without renewal on a move or layer gain', () => {
  const { b, u, buff, add, step } = field();
  const n = u._openingBlock.updates;
  close(buff().timeLeft, 100 - n * FIXED_STEP);
  step(2970 - n);
  close(buff().timeLeft, 100 - 2970 * FIXED_STEP);
  add(7);
  assert.ok(b.moveRedeploy(u, 10, 6));
  step(30);
  close(buff().timeLeft, 100 - 3000 * FIXED_STEP);
  step();
  assert.equal(buff(), null);
  assert.equal(b.errorCount, 0);
});

test('inactive Kazimierz grants nothing; other versions and fields keep the live layer reader', () => {
  assert.equal(field({ bonds: {} }).buff(), null);
  for (const opts of [{ round: 14 }, { version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }]) {
    const { add, buff, step } = field({ ...opts, layers: 9 });
    assert.equal(buff().mods.atkFlat, 10);
    add(1);
    step(2);
    assert.equal(buff().mods.atkFlat, 20);
  }
});
