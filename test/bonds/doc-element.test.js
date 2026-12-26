import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { close } from '../helpers/bondReaders.js';
import { docField, setAttack } from '../helpers/docAura.js';

after(() => { setGameData(null); resetData(); });

test('Doc restores all five gauges after HP, never the spare slot or an extra one-second installment', () => {
  const { b, v, step } = docField({ count: 2 });
  assert.equal(v._docEp.rate, 80);
  v.hp -= 500;
  Object.assign(v.elem, { neural: 100, erosion: 100, burn: 100, apoptosis: 100, anger: 1, necrosis: 100 });
  const atHeal = [];
  b.on('hpChanged', ({ target }) => { if (target === v) atHeal.push(v.elem.burn); });
  for (const damage of [98, 95, 92]) {
    step();
    for (const key of ['neural', 'erosion', 'burn', 'apoptosis']) assert.equal(v.elem[key], damage);
    assert.equal(v.elem.anger, 0);
    assert.equal(v.elem.necrosis, 100);
  }
  assert.deepEqual(atHeal, [100, 98, 95]);
  step(27);
  assert.equal(v.elem.burn, 20);
  step();
  assert.equal(v.elem.burn, 18);
  assert.equal(v.elem.necrosis, 100);
  assert.equal(b.errorCount, 0);
});

test('each source supplies its sampled rate and losing one keeps elapsed time on the total clock', () => {
  const { a, b, v, unit, renew, step } = docField({ second: true });
  const other = unit(3);
  setAttack(a, 125);
  setAttack(other, 125);
  b.retreat(other);
  renew(a);
  v.elem.erosion = 100;
  step();
  close(v._docEp.rate, 10);
  assert.equal(v.elem.erosion, 100);
  assert.ok(b.redeploy(other, { free: true }));
  step();
  close(v._docEp.rate, 20);
  assert.equal(v.elem.erosion, 99);
  const timer = v._docEp.timer;
  b.retreat(a);
  assert.equal(v._docEp.timer, timer);
  close(v._docEp.rate, 10);
  b.kill(other);
  assert.equal(v._docEp, undefined);
  step(6);
  assert.equal(v.elem.erosion, 99);
});

test('EP does not bank at full health, under a burst lock or across a new deployment', () => {
  const { v, b, step, renew, a, add } = docField();
  step(3);
  v.elem.neural = 100;
  step();
  assert.equal(v.elem.neural, 98);
  b.addBuff(v, { key: 'burst', flags: { burstLock: true } });
  step(5);
  assert.equal(v.elem.neural, 98);
  b.removeBuff(v, 'burst');
  step();
  assert.equal(v.elem.neural, 96);
  b.kill(v);
  assert.equal(v._docEp, undefined);
  assert.ok(b.redeploy(v, { free: true }));
  v.elem.neural = 100;
  step();
  assert.equal(v.elem.neural, 98);
  renew(a);
  assert.equal(v._docEp, undefined);
  step(8);
  setAttack(a, 1200);
  step();
  close(v._docEp.rate, 96);
  add(10);
  setAttack(a, 1000);
  step(9);
  close(v._docEp.rate, 86);
  setAttack(a, 0);
  step(9);
  assert.equal(v._docEp, undefined);
  assert.equal(b.errorCount, 0);
});

test('legacy recovery remains a single periodic grant outside regular boards', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_multi_normal' }]) {
    const { v, step } = docField(opts);
    v.elem.burn = 100;
    step(29);
    assert.equal(v.elem.burn, 100);
    assert.equal(v._docEp, undefined);
    step(2);
    assert.equal(v.elem.burn, 20);
  }
});
