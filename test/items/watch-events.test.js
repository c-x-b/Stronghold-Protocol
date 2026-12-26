import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { battleStore, setGameData } from '../../server/sim/content/support/index.js';
import { install as items, installItem } from '../../server/sim/content/items/battle.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field(cost, grade = 'a', { round = 9, windup = 0 } = {}) {
  const raw = getVersionData('act3autochess@V3_1_1');
  setGameData(raw);
  const actor = chessRec({ id: 'actor', skill: { spCost: cost }, skillLeads: { 1: windup } });
  const id = 'chess_item_4_11_e_' + grade;
  const h = makeBattle({
    content: 'lite', extraContent: [items], modeId: 'mode_multi_abyss', round, autoFinish: false,
    data: { ...raw, chess: { actor } },
    units: [{ uid: 1, chessId: 'actor', row: 10, col: 3, items: [id] }],
  });
  const { b, unit } = h;
  b.start();
  const u = unit(1);
  const grant = [...battleStore(b, 'items:rt').grants.get(u).values()][0];
  return { ...h, grant, u };
}

test('pocket watch discounts only costs strictly above three and rolls back exactly its own changes', () => {
  for (const grade of ['a', 'b']) for (const cost of [1, 2, 3, 4, 20]) {
    const { b, u, grant } = field(cost, grade);
    const expected = cost <= 3 ? cost : cost === 4 ? 3 : grade === 'a' ? 16 : 12;
    assert.equal(u.skill.spCost, expected);
    if (cost <= 3) {
      assert.equal(u.skill.spCostMul, 1);
      assert.equal(u.s.spCostFlat, 0);
    }
    grant.dispose();
    assert.equal(u.skill.spCostMul, 1);
    assert.equal(u.skill.spCost, cost);
    assert.equal(b.errorCount, 0);
  }
  assert.equal(field(2, 'b', { round: 14 }).u.skill.spCost, 3);
});

test('pocket watch checks the current cost and leaves an existing discount alone', () => {
  const { b, u, grant } = field(20);
  grant.dispose();
  u.skill.spCostMul = 0.15;
  const copy = installItem(b, u, 'chess_item_4_11_e_b');
  assert.equal(u.skill.spCost, 3);
  assert.equal(u.skill.spCostMul, 0.15);
  copy.dispose();
  assert.equal(u.skill.spCostMul, 0.15);
});

const activate = u => assert.ok(u.skill.activate('test', { free: true }));

test('pocket watch follows short skills immediately, even without a cost discount', () => {
  for (const grade of ['a', 'b']) {
    const { b, step, u, grant } = field(2, grade);
    step(4);
    activate(u);
    assert.equal(u.s.aspd, 75);
    step(3);
    u.skill.stop();
    assert.equal(u.s.aspd, 100);
    activate(u);
    assert.equal(u.s.aspd, 75);
    grant.dispose();
    assert.equal(u.s.aspd, 100);
    step(20);
    assert.equal(u.s.aspd, 100);
    assert.equal(b.errorCount, 0);
  }
});

test('pocket watch ignores interrupted windup and keeps the new cast on reentrant end or revival', () => {
  const w = field(20, 'a', { windup: 0.5 });
  activate(w.u);
  assert.ok(w.u.skill.cast?.windup);
  assert.equal(w.u.s.aspd, 100);
  w.b.retreat(w.u);
  w.step(18);
  assert.equal(w.u.s.aspd, 100);

  const { b, u } = field(20);
  activate(u);
  b.on('skillEnd', () => activate(u), { priority: 20, once: true });
  u.skill.stop();
  assert.equal(u.skill.activations, 2);
  assert.equal(u.s.aspd, 75);
  b.on('death', () => {
    assert.ok(b.redeploy(u));
    assert.equal(u.s.aspd, 100);
    activate(u);
  }, { priority: 20, once: true });
  b.kill(u);
  assert.equal(u.s.aspd, 75);
  u.skill.stop();
  assert.equal(u.s.aspd, 100);
  assert.equal(b.errorCount, 0);
});

test('outside regulation the pocket watch still samples the active skill periodically', () => {
  const { u, step } = field(20, 'b', { round: 14 });
  step(3);
  activate(u);
  assert.equal(u.s.aspd, 100);
  step(16);
  assert.equal(u.s.aspd, 75);
});
