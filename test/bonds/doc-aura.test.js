import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { close } from '../helpers/bondReaders.js';
import { docField, setAttack } from '../helpers/docAura.js';

after(() => { setGameData(null); resetData(); });
const check = (u, regen, resistance = 0) => {
  close(u.s.hpRegen, regen);
  close(u.s.dmgTakenMul, 1 - resistance);
};

test('Doc reads live ATK even at unchanged layers, on the recipient’s own phase', () => {
  const { b, a, v, renew, add, step } = docField();
  check(v, 160, 0.15);
  renew(a);
  check(v, 0);
  step(3);
  renew(v);
  step(5);
  check(a, 160, 0.15);
  check(v, 160, 0.15);
  setAttack(a, 1200);
  step();
  check(a, 192, 0.15);
  check(v, 160, 0.15);
  step(3);
  check(v, 192, 0.15);
  setAttack(a, 1000);
  add(10);
  step(6);
  check(a, 172, 0.158);
  check(v, 192, 0.15);
  step(3);
  check(v, 172, 0.158);
  assert.equal(b.errorCount, 0);
});

test('Doc regenerates through heal prevention and loses the aura on exit, with no lingering short buff', () => {
  const { b, a, v, step } = docField({ count: 2 });
  check(v, 160);
  b.addBuff(v, { key: 'test', flags: { healFree: true, noHeal: true } });
  v.hp = 500;
  step();
  assert.ok(v.hp > 500 && v.hp < 510);
  assert.ok(b.moveRedeploy(v, 10, 8));
  check(v, 0);
  setAttack(a, 1200);
  assert.ok(b.moveRedeploy(v, 10, 5));
  check(v, 0);
  step();
  check(v, 192);
  a.rangeKeySet = new Set();
  b.emit('skillEnd', { unit: a, reason: 'interrupt' });
  check(v, 0);
  b._refreshRange(a);
  step();
  check(v, 192);
  assert.equal(b.errorCount, 0);
});

test('Doc stacks HP by source but uses only the strongest remaining shelter', () => {
  const { b, a, v, unit, step, renew, add } = docField({ second: true });
  const later = unit(3);
  check(v, 320, 0.15);
  renew(later);
  check(v, 160, 0.15);
  add(10);
  step();
  check(v, 332, 0.158);
  b.retreat(later);
  check(v, 160, 0.15);
  b.kill(a);
  check(v, 0);
  assert.ok(b.redeploy(a, { free: true }));
  step();
  check(v, 172, 0.158);
  assert.equal(b.errorCount, 0);
});

test('other boards retain the quarter-second refresh', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_multi_normal' }]) {
    const { v, step } = docField(opts);
    check(v, 0);
    step(9);
    close(v.s.hpRegen, 160);
  }
});
