import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', late = false, pair = false, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const raw = getVersionData(version);
  const skill = { spType: 'INCREASE_WHEN_ATTACK', spCost: 20 };
  const data = { ...raw, chess: { ...raw.chess,
    shot: chessRec({ id: 'shot', profession: 'SNIPER', skill }),
    time: chessRec({ id: 'time', profession: 'SNIPER' }),
    guard: chessRec({ id: 'guard', skill }),
  } };
  setGameData(data);
  const archet = 'chess_char_3_16_' + grade;
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 1, autoFinish: false, hooks: [],
    units: [
      { uid: 1, chessId: archet, row: 10, col: late ? 6 : 3, skillIndex: 0 },
      { uid: 2, chessId: 'time', row: 10, col: 4 },
      { uid: 3, chessId: 'shot', row: 10, col: late ? 3 : 6 },
      { uid: 4, chessId: 'guard', row: 10, col: 7 },
      ...(pair ? [{ uid: 5, chessId: archet, skillIndex: 0, row: 10, col: 8 }] : []),
    ], ...opts });
  const { b, unit } = h;
  const payments = [];
  b.on('spGain', c => { if (c.reason === 'talent') payments.push([c.unit.uid, b.tickCount, c.amount]); });
  b.start();
  for (const u of b.allyUnits) u.skill.opReadyAt = Infinity;
  return { ...h, u: unit(1), a: unit(3), payments };
}

test('Archet grants each attack-SP sniper its own Q32 ticks from first coverage', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, step, payments } = field({ grade });
    step(74);
    assert.deepEqual(payments, [[1, 10, 1], [3, 20, 1]]);
    u.skill.setSpTotal(0);
    step(249);
    assert.deepEqual(payments.filter(x => x[0] === 3).map(x => x[1]), [20, 95, 170, 245, 321]);
    assert.equal(b.errorCount, 0);
  }
});

test('a later source covers a previously deployed sniper during preparation', () => {
  const { b, payments, step } = field({ late: true });
  step(21);
  assert.deepEqual(payments, [[1, 20, 1], [3, 20, 1]]);
  assert.equal(b.errorCount, 0);
  const early = field({ late: true, round: 13 });
  assert.deepEqual(early.payments, [[3, 0, 1], [1, 0, 1]]);
});

test('a locked or full holder spends its tick without storing a payment', () => {
  const { b, u, a, payments, step } = field();
  u.skill.setSpTotal(u.skill.spCost);
  b.addBuff(a, { key: 'lock', flags: { noSp: true } });
  step(21);
  u.skill.setSpTotal(0);
  b.removeBuff(a, 'lock');
  step(64);
  assert.deepEqual(payments, []);
  step(11);
  assert.deepEqual(payments, [[1, 85, 1], [3, 95, 1]]);
});

test('a move preserves the holder, a real redeploy resets it, and the last withdrawal detaches it', () => {
  for (const who of ['source', 'sniper']) {
    const { b, u, a, payments, step, spawn } = field();
    step(15);
    const enemy = spawn('enemy_1046_agent', { pos: [10, 6] });
    assert.ok(b._checkBlock(enemy));
    assert.ok(b.moveRedeploy(a, 11, 6));
    assert.ok(!enemy.blockedBy);
    b.kill(enemy);
    step(6);
    assert.equal(a.skill.spTotal, 1);
    const out = who === 'source' ? u : a;
    b.retreat(out);
    step(5);
    assert.ok(b.redeploy(out, { free: true }));
    payments.length = 0;
    step(74);
    assert.deepEqual(payments.filter(x => x[0] === 3), []);
    step();
    assert.deepEqual(payments.filter(x => x[0] === 3), [[3, 100, 1]]);
    b.retreat(u);
    step(80);
    assert.equal(payments.filter(x => x[0] === 3).length, 1);
    assert.equal(b.errorCount, 0);
  }
});

test('two carriers cannot double the award, and a plus effect suppresses the ordinary award', () => {
  const { b, u, a, payments, step } = field({ pair: true });
  step(21);
  assert.equal(a.skill.spTotal, 1);
  b.retreat(u);
  b.addBuff(a, { key: 'archet_t_1[plus]' });
  step(100);
  assert.equal(payments.filter(x => x[0] === 3).length, 1);
  b.removeBuff(a, 'archet_t_1[plus]');
  step(75);
  assert.equal(a.skill.spTotal, 2);
  assert.equal(b.errorCount, 0);
});

test('other boards still use a shared post-start timer', () => {
  for (const opts of [{ modeId: 'mode_multi_normal' }, { round: 14 }, { version: 'act3autochess@V3_1' }]) {
    const { payments, step } = field(opts);
    step(70);
    assert.deepEqual(payments, []);
    step(7);
    assert.deepEqual(payments.map(x => x[0]), [1, 3]);
  }
});
