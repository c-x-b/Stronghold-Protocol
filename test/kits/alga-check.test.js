import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', potential = 4, skillIndex = 0, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 11, autoFinish: false, hooks: [], units: [
    { uid: 1, chessId: (version === 'act3autochess@V3_1' ? 'chess_char_3_26_' : 'chess_char_3_25_') + grade, potential, skillIndex, row: 10, col: 4, dir: 'RIGHT' },
    { uid: 2, chessId: 'chess_char_1_05_a', row: 9, col: 4 },
    { uid: 3, chessId: 'chess_char_1_05_a', row: 9, col: 7 },
  ], ...opts });
  const { b } = h;
  b.start();
  for (const uid of [1, 2, 3]) {
    h.unit(uid).atkCd = 999;
    h.unit(uid).skill.opReadyAt = Infinity;
  }
  const enemy = (x, key = 'enemy_1045_hammer_2') => {
    const e = h.spawn(key, { pos: [10, x], mods: { atkMul: 0, speedMul: 0, hpMul: 100 } });
    e.atkCd = 999;
    return e;
  };
  return { ...h, u: h.unit(1), a: h.unit(2), other: h.unit(3), enemy };
}

function bonus(a) {
  return Math.round((a.findBuff('alga:aura')?.mods.atkPct ?? 0) * 100);
}

test('Alga samples elite presence on recipient clocks, reading potential rather than grade', () => {
  for (const grade of ['a', 'b']) for (const potential of [4, 5]) {
    const { b, step, u, a, other, enemy } = field({ grade, potential });
    assert.equal(bonus(a), 5);
    assert.equal(bonus(other), 0);
    enemy(5, 'enemy_1046_agent');
    step(4);
    assert.equal(bonus(a), 5);
    const e = enemy(6);
    b.addBuff(e, { key: 'hidden', flags: { stealth: true } });
    e.motion = 'FLY';
    assert.ok(b.relocate(other, 9, 5));
    const raised = potential === 5 ? 12 : 10;
    assert.equal(bonus(other), raised);
    step();
    assert.equal(bonus(a), 5);
    step();
    assert.equal(bonus(a), raised);
    assert.ok(!b.enemiesInKeys(u.rangeKeys, u, { canHitFly: true }).includes(e));
    e.x = 9;
    step();
    assert.equal(bonus(a), raised);
    assert.equal(bonus(other), 5);
    step(2);
    assert.equal(bonus(a), 5);
    assert.equal(b.errorCount, 0);
  }
});

test('Alga counts a blocked elite outside her attack tiles until a nonlethal release', () => {
  const { b, u, a, enemy, step } = field();
  const e = enemy(4);
  assert.ok(b._checkBlock(e));
  e.x = 8;
  step(3);
  assert.equal(e.blockedBy, u);
  assert.equal(bonus(a), 10);
  b.releaseBlocked(u);
  assert.equal(e.blockedBy, null);
  step(3);
  assert.equal(bonus(a), 5);
  assert.ok(e.alive);
});

test('Alga removes the old effect as soon as a recipient or the source leaves', () => {
  const { b, a, u, enemy, step } = field();
  enemy(5, 'enemy_1050_lslime');
  step(3);
  assert.equal(bonus(a), 10);
  assert.ok(b.relocate(a, 9, 8));
  assert.equal(bonus(a), 0);
  assert.ok(b.relocate(a, 9, 4));
  assert.equal(bonus(a), 10);
  b.kill(u);
  assert.equal(bonus(a), 0);
  assert.ok(b.redeploy(u, { free: true }));
  assert.equal(bonus(a), 10);
  assert.ok(b.relocate(u, 10, 1));
  assert.equal(bonus(a), 0);
});

test('Alga S2 and older rules retain the original periodic refresh', () => {
  for (const opts of [{ skillIndex: 1 }, { round: 14 }, { version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }]) {
    const { b, a, step } = field(opts);
    assert.equal(bonus(a), 0);
    step();
    assert.equal(bonus(a), 5);
    b.relocate(a, 9, 8);
    assert.equal(bonus(a), 5);
  }
});

test('two Algas do not stack; losing the stronger provider leaves the other bonus', () => {
  const { b, u, a, other, enemy, step } = field({ units: [
    { uid: 1, chessId: 'chess_char_3_25_a', potential: 4, skillIndex: 0, row: 10, col: 4, dir: 'RIGHT' },
    { uid: 2, chessId: 'chess_char_1_05_a', row: 9, col: 4 },
    { uid: 3, chessId: 'chess_char_3_25_a', potential: 5, skillIndex: 0, row: 10, col: 3, dir: 'RIGHT' },
  ] });
  enemy(5);
  step(3);
  assert.equal(bonus(a), 12);
  assert.equal(a.findBuff('alga:aura').source, other);
  b.retreat(other);
  assert.equal(bonus(a), 10);
  assert.equal(a.findBuff('alga:aura').source, u);
  b.retreat(u);
  assert.equal(bonus(a), 0);
});

test('a same-tick new source or recipient checks on entry rather than waiting on the old timer', () => {
  for (const source of [true, false]) {
    const { b, u, a, step, enemy } = field();
    step();
    const e = enemy(5);
    const t = source ? u : a;
    const life = t._lifeSeq;
    b.on('death', c => { if (c.unit === t) b.redeploy(t, { free: true }); }, { priority: 100 });
    b.kill(t);
    assert.notEqual(t._lifeSeq, life);
    assert.equal(bonus(a), 10);
    e.x = 9;
    step(2);
    assert.equal(bonus(a), 10);
    step();
    assert.equal(bonus(a), 5);
  }
});
