import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ pair = false, grade = 'a', potential = 1, ...opts } = {}) {
  const raw = getVersionData('act3autochess@V3_1_1');
  setGameData(raw);
  const units = (pair ? [1, 2] : [1]).map(uid => ({ uid, row: 10, col: uid + 2, skillIndex: 2,
    chessId: 'chess_char_5_17_' + grade, dir: 'RIGHT', potential }));
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, units, timeLimit: 150, autoFinish: false, ...opts });
  h.b.start();
  return { ...h, u: h.unit(1), a: h.unit(2) };
}

const suit = u => u.findBuff('saria:suit');

test('Saria counts suit updates through preparation and movement, keeping the remainder and five-stack cap', () => {
  for (const potential of [1, 5]) {
    const { b, u, a, step } = field({ pair: true, potential });
    assert.equal(u._openingBlock.updates, 94);
    step(600 - 94);
    assert.ok(!suit(u) && !suit(a));
    assert.ok(b.moveRedeploy(u, 11, 4));
    b.releaseBlocked(u);
    step();
    assert.equal(suit(u).stacks, 1);
    assert.deepEqual(suit(u).mods, potential === 1 ? { atkPct: 0.05, defPct: 0.04 } : { atkPct: 0.06, defPct: 0.05 });
    step(4);
    assert.ok(!suit(a));
    step();
    assert.equal(suit(a).stacks, 1);
    step(594);
    assert.equal(suit(u).stacks, 1);
    step();
    assert.equal(suit(u).stacks, 2);
    step(2400);
    assert.equal(suit(u).stacks, 5);
    assert.equal(b.errorCount, 0);
  }
});

test('a fresh Saria starts at zero even if the previous life was one step from a second stack', () => {
  const { b, u, step } = field();
  step(1200 - 94);
  assert.equal(suit(u).stacks, 1);
  b.retreat(u);
  assert.ok(b.redeploy(u, { free: true }));
  step(600);
  assert.ok(!suit(u));
  step();
  assert.equal(suit(u).stacks, 1);
  assert.equal(b.errorCount, 0);
});

test('outside regulation the suit still uses elapsed battle time', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_single_18' }]) {
    const { u, step } = field(opts);
    step(599);
    assert.ok(!suit(u));
    step(2);
    assert.equal(suit(u).stacks, 1);
  }
});
