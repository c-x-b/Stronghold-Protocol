import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ cost = 5, count = 5, charges = 1, items = [], version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const raw = getVersionData(version);
  const gold = chessRec({ id: 'gold', golden: true, skill: { spType: 'INCREASE_WHEN_ATTACK', spCost: cost, maxChargeTime: charges } });
  const plain = chessRec({ id: 'plain', skill: { spCost: 5 } });
  const data = { ...raw, chess: { ...raw.chess, gold, plain } };
  setGameData(data);
  const units = Array.from({ length: count }, (_, i) => ({ uid: i + 1, chessId: 'gold', row: 10, col: 3 + i, items }));
  units.push({ uid: 8, chessId: 'plain', row: 11, col: 5 });
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 13, autoFinish: false, units,
    bonds: { suntShip: { active: count >= 2, tier: count >= 5 ? 2 : 1, count, layers: 0 } }, ...opts });
  h.b.start();
  const u = h.unit(1);
  return { ...h, u, sk: u.skill };
}

test('Sunt rounds the discounted cost up per charge without replacing base cost', () => {
  for (const [cost, expected] of [[5, 4], [17, 12], [35, 25], [30, 21], [1, 1], [0, 0]]) {
    const { b, sk, unit, step } = field({ cost });
    step(15);
    assert.equal(sk.baseSpCost, cost);
    assert.equal(sk.spCost, expected);
    assert.equal(unit(2).skill.spCost, expected);
    assert.equal(unit(8).skill.spCost, 5);
    assert.equal(b.errorCount, 0);
  }
  const { sk, step } = field({ charges: 2 });
  step(15);
  sk.setSpTotal(100);
  assert.deepEqual([sk.spCost, sk.maxCharges, sk.spTotal], [4, 2, 8]);
});

test('Sunt keeps its separate attack and cost thresholds', () => {
  for (const count of [1, 2, 4, 5]) {
    const { sk, u, step } = field({ count });
    assert.equal(u.s.atk, 500 * (count >= 2 ? 1.3 : 1));
    step(15);
    assert.equal(sk.spCost, count === 5 ? 4 : 5);
  }
});

test('legacy multipliers stay in place for other boards and a pocket watch', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_single_18' },
    { items: ['chess_item_4_11_e_a'] }]) {
    const { sk, step } = field(opts);
    step(15);
    assert.equal(sk.spCostMul, 0.7);
    assert.equal(sk.spCost, 3);
  }
});

test('the mode change updates both copies of a five-cost elite once after tick 14 objects', () => {
  const units = Array.from({ length: 5 }, (_, i) => ({ uid: i + 1, chessId: 'chess_char_6_14_b', row: 10, col: 3 + i, skillIndex: 0 }));
  const { b, u, sk, unit, step } = field({ units });
  assert.equal(sk.id, 'skchr_blkkgt_1');
  assert.equal(sk.spCost, 5);
  const costs = [];
  b.on('normalModeStart', () => costs.push([b.tickCount, sk.spCost]), { priority: 1 });
  step(14);
  assert.equal(sk.spCost, 5);
  sk.setSpTotal(4);
  step();
  assert.deepEqual(costs, [[14, 5]]);
  assert.deepEqual([sk.spCost, sk.spTotal, sk.ready, unit(2).skill.spCost], [4, 4, true, 4]);
  b.emit('normalModeStart', {});
  b.retreat(u);
  assert.ok(b.redeploy(u, { free: true }));
  assert.deepEqual([sk.spCost, sk.baseSpCost], [4, 5]);
  assert.equal(b.errorCount, 0);
});
