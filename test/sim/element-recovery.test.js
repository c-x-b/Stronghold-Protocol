import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { burstLocked } from '../../server/sim/attack.js';
import { DataSource } from '../../server/sim/simdata.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

after(resetData);

const current = 'act3autochess@V3_1_1';
const { enemies } = getVersionData(current);
const guard = chessRec({ id: 'guard', skill: null, stats: { maxHp: 100000, atk: 0 } });

function burst(element, side, { version = current, modeId = 'mode_multi_abyss', round = 2 } = {}) {
  const data = new DataSource({ config: { version: { id: version } }, enemies, chess: { guard } });
  const h = makeBattle({ data, modeId, round, autoFinish: false, content: 'none', hooks: [],
    units: [{ uid: 1, chessId: 'guard', row: 10, col: 3 }] });
  const { b } = h;
  b.start();
  const target = side === 'ally' ? h.unit(1) : h.spawn('enemy_1251_lysyta', {
    pos: [9, 10], mods: { speedMul: 0, hpMul: 1000 },
  });
  const apply = (type, amount) => b.dealElementDamage({ source: null, target, amount, element: type });
  // Start between updates so the first recovery step is unambiguous. No cooldown modifiers.
  assert.equal(apply(element === 'erosion' ? 'burn' : 'erosion', 1), 1);
  assert.ok(apply(element, target.gaugeMax) > 0);
  const lock = target.findBuff(element + 'Burst');
  assert.ok(burstLocked(target));
  return { h, b, target, lock, apply };
}

test('a ten-second burst still blocks new element damage after 300 regular updates', () => {
  for (const side of ['ally', 'enemy']) for (const element of ['burn', 'neural']) {
    const { h, b, target, lock, apply } = burst(element, side);
    assert.equal(lock.timeLeft, 10);
    h.step(299);
    // Independent Q32 remainders for a recovery speed of one, with no early-exit tolerance.
    for (const remainder of [143206400, 40960]) {
      assert.equal(lock.timeLeft * 4294967296, remainder);
      assert.ok(burstLocked(target));
      assert.equal(apply('erosion', 1), 0);
      h.step();
    }
    assert.equal(burstLocked(target), false);
    assert.equal(target.findBuff(element + 'Burst'), null);
    assert.equal(target.elem[element], 0);
    assert.equal(target.elem.erosion, 0);
    assert.equal(apply('erosion', 1), 1);
    h.step();
    assert.equal(target.elem.erosion, 1);
    assert.equal(b.errorCount, 0);
  }
});

test('the recovery boundary follows the burst duration, including eight and fifteen seconds', () => {
  for (const [element, steps, remainder] of [['erosion', 240, 32768], ['apoptosis', 450, 61440]]) {
    const { h, b, target, lock, apply } = burst(element, 'enemy');
    h.step(steps);
    assert.equal(lock.timeLeft * 4294967296, remainder);
    assert.equal(apply('burn', 1), 0);
    h.step();
    assert.equal(burstLocked(target), false);
    assert.equal(apply('burn', 1), 1);
    assert.equal(b.errorCount, 0);
  }
});

test('other versions, modes and boss rounds retain their ten-second lock boundary', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { version: 'act3autochess@V3_1_2' },
    { modeId: 'mode_multi_normal' }, { round: 14 }]) {
    const { h, b, target, apply } = burst('burn', 'enemy', opts);
    h.step(299);
    assert.equal(apply('neural', 1), 0);
    h.step();
    assert.equal(burstLocked(target), false);
    assert.equal(apply('neural', 1), 1);
    assert.equal(b.errorCount, 0);
  }
});
