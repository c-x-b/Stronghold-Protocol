import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { elementBurst } from '../../server/sim/attack/element.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ version = 'act3autochess@V3_1_1', pair = false, ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, autoFinish: false,
    units: (pair ? ['a', 'b'] : ['a']).map((grade, i) => ({
      uid: i + 1, row: 10, col: i + 3, chessId: 'chess_char_6_07_' + grade, skillIndex: 2,
    })), ...opts });
  const { b, unit } = h;
  b.start();
  const u = unit(1);
  const e = h.spawn('enemy_1251_lysyta', { pos: [10, 8], mods: { speedMul: 0, hpMul: 100 } });
  const burst = () => elementBurst(b, u, e, 'neural');
  return { ...h, u, e, burst };
}

test('neural recovery removal or expiry drops the ASPD cut before the next attack', () => {
  for (const early of [false, true]) {
    const { b, e, u, burst, step } = field();
    const before = e.hp;
    burst();
    assert.equal(before - e.hp, 6000);
    assert.equal(e.findBuff('palsy').stacks, 3);
    const value = u.def.talents[1].bb.attack_speed;
    assert.equal(e.s.aspd, e.base.aspd + value);
    if (early) b.removeBuff(e, 'neuralBurst');
    else {
      const atEnd = [];
      e.findBuff('neuralBurst').timeLeft = 0.01;
      b.addBuff(e, { key: 'sample', onTick() { atEnd.push(e.s.aspd); } });
      step();
      assert.deepEqual(atEnd, [e.base.aspd]);
    }
    assert.equal(e.s.aspd, e.base.aspd);
    assert.equal(b.errorCount, 0);
  }
});

test('the stronger source wins until withdrawn, and a new deployment checks an existing burst', () => {
  const { b, e, u, unit, burst } = field({ pair: true });
  const strong = unit(2);
  burst();
  const speed = a => a.def.talents[1].bb.attack_speed;
  assert.ok(speed(strong) < speed(u));
  assert.equal(e.s.aspd, e.base.aspd + speed(strong));
  b.retreat(strong);
  assert.equal(e.s.aspd, e.base.aspd + speed(u));
  b.retreat(u);
  assert.equal(e.s.aspd, e.base.aspd);
  assert.ok(b.redeploy(strong));
  assert.equal(e.s.aspd, e.base.aspd + speed(strong));
  assert.equal(b.errorCount, 0);
});

test('a stale recovery callback cannot clear a later burst, including after rebirth', () => {
  const { b, u, e, burst, spawn, step } = field();
  burst();
  const old = e.findBuff('neuralBurst');
  b.removeBuff(e, old);
  burst();
  old.onExpire({ battle: b, unit: e, buff: old });
  assert.equal(e.s.aspd, e.base.aspd + u.def.talents[1].bb.attack_speed);
  const husk = spawn('enemy_1292_duskld', { pos: [10, 9], mods: { hpMul: 100, speedMul: 0 } });
  elementBurst(b, u, husk, 'neural');
  b.kill(husk);
  step(32);
  assert.equal(husk.form, 'husk');
  assert.ok(husk.findBuff('neuralBurst'));
  assert.equal(husk.s.aspd, husk.base.aspd + u.def.talents[1].bb.attack_speed);
  b.removeBuff(husk, 'neuralBurst');
  assert.equal(husk.s.aspd, husk.base.aspd);
  assert.equal(b.errorCount, 0);
});

test('older modes retain the short timed effect after the recovery lock ends', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_multi_normal' }]) {
    const { b, e, burst, step } = field(opts);
    burst();
    b.removeBuff(e, 'neuralBurst');
    assert.ok(e.s.aspd < e.base.aspd);
    step(6);
    assert.equal(e.s.aspd, e.base.aspd);
  }
});
