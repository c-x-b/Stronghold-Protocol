import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { close, readers } from '../helpers/bondReaders.js';

after(() => { setGameData(null); resetData(); });
const field = opts => readers('preciShip', { count: 3, ...opts });
const key = 'bond:preciShip';
const check = (u, atk, pen = 0.3) => {
  close(u.s.atk, atk);
  close(u.s.defIgnorePct, pen);
  close(u.s.resIgnorePct, pen);
};

test('Precision gates membership by deploy class and applies penetration once per active holder', () => {
  for (const count of [2, 3]) {
    const { a, v, melee, flex, step } = field({ count });
    check(a, 1100, count === 3 ? 0.3 : 0);
    check(melee, 1000, 0);
    for (const u of [v, flex]) check(u, count === 3 ? 1100 : 1000, count === 3 ? 0.3 : 0);
    step(18);
    assert.equal(a.buffs.filter(bf => bf.key === key).length, 1);
    check(a, 1100, count === 3 ? 0.3 : 0);
  }
});

test('updates 1, 9 and 18 stay personal through a move, idle layer events and an actual redeployment', () => {
  const { b, a, v, renew, add, remove, step } = field();
  renew(a);
  check(a, 1000, 0);
  step(3);
  renew(v);
  step(4);
  assert.ok(b.moveRedeploy(a, 11, 4));
  step();
  add(10);
  check(a, 1100);
  step();
  check(a, 1220);
  check(v, 1100);
  remove(9);
  step(3);
  check(v, 1112);
  check(a, 1220);
  step(6);
  check(a, 1112);
  const held = a.findBuff(key);
  step(9);
  assert.equal(a.findBuff(key), held);
  remove(1);
  step(9);
  check(a, 1100);
  const zero = a.findBuff(key);
  step(9);
  assert.notEqual(a.findBuff(key), zero);
  assert.equal(b.errorCount, 0);
});

test('Precision retains preparation phase and Q32 drift beyond update 297', () => {
  const { a, add, renew, step } = field();
  assert.equal(a._openingBlock.updates, 73);
  add(1);
  step(7);
  check(a, 1100);
  step();
  check(a, 1112);
  renew(a);
  step(297);
  add(1);
  step(9);
  check(a, 1112);
  step();
  check(a, 1124);
});

test('older and non-regular boards still grant Precision before deployment', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_multi_normal' }]) {
    const { a, renew } = field(opts);
    renew(a);
    assert.ok(a.findBuff(key)?.persist);
  }
});

test('two seats read their own counts on either side of an attack', () => {
  const players = [0, 1].map(seat => ({
    playerId: 'p' + (seat + 1), seat, side: 'L',
    units: [{ uid: seat + 1, chessId: 'member', row: 10, col: 4 + seat }],
    bonds: { preciShip: { active: true, count: 2, tier: 1, layers: seat } },
  }));
  const { a, v, renew, add, step, b, spawn } = field({ players });
  renew(a);
  step(8);
  const target = spawn('enemy_1046_agent', { pos: [10, 8], mods: { hpMul: 100, defMul: 0 } });
  const attack = () => b.dealDamage({ source: a, target, amount: a.s.atk, type: 'phys', isAttack: true });
  add(10);
  close(attack(), 1100);
  step();
  close(attack(), 1220);
  check(v, 1112, 0);
});
