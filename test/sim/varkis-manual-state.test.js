import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', version = 'act3autochess@V3_1_1', skillIndex = 1, count = 1, ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const units = Array.from({ length: count }, (_, i) => ({
    uid: i + 1, chessId: 'chess_char_1_10_' + grade, row: 10, col: 4 + i * 3, dir: 'RIGHT', skillIndex,
  }));
  const h = makeBattle({ data, units, modeId: 'mode_multi_abyss', round: 3, autoFinish: false, ...opts });
  const b = h.b, starts = [];
  b.start();
  // Observe the manual spend, before the separate ten-tick skill wind-up.
  for (const { uid } of units) {
    const sk = h.unit(uid).skill;
    const check = sk.checkManualSkill.bind(sk);
    sk.checkManualSkill = () => {
      if (!check()) return false;
      starts.push([b.tickCount, uid]);
      return true;
    };
  }
  const u = h.unit(1);
  const spawn = (col = 5) => {
    const e = h.spawn('enemy_1251_lysyta', { pos: [10, col], mods: { speedMul: 0, hpMul: 500 } });
    e.atkCd = 999;
    return e;
  };
  const ready = (unit = u) => unit.skill.gainSp(999, 'test');
  return { ...h, u, ready, spawn, starts };
}

test('Varkis S2 visits the attack state after a lost target, before and after the strike', () => {
  for (const grade of ['a', 'b']) for (const start of [0, 10]) {
    const { step, b, spawn, u, ready, starts } = field({ grade });
    step(start);
    const e = spawn();
    step(1);
    assert.ok(u.swing);
    b.kill(e);
    ready();
    step(20 - start);
    assert.equal(!!u.swing, start === 10);
    assert.deepEqual(starts, []);
    step();
    assert.deepEqual(starts, [[21, 1]]);
  }
});

test('no attack history from cooldown alone or after the first ready search fails', () => {
  for (const attack of [true, false]) {
    const { step, b, spawn, u, ready, starts } = field();
    if (attack) {
      step(3);
      const e = spawn();
      step();
      b.kill(e);
    } else u.atkCd = 10;
    step(39 - b.tickCount);
    ready();
    step();
    assert.deepEqual(starts, []);
    spawn();
    step(6);
    assert.deepEqual(starts, [[45, 1]]);
  }
});

test('a real block counts without an attackable target, but release and stale links do not', () => {
  for (const change of ['none', 'release', 'stale']) {
    const { step, b, spawn, u, ready, starts } = field();
    u.atkCd = 10;
    ready();
    step(21);
    const e = spawn(4);
    assert.ok(b._checkBlock(e));
    b.addBuff(e, { key: 'hidden', flags: { untargetable: true } });
    assert.equal(b.blockedTargets(u, u.profile).length, 0);
    if (change !== 'none') {
      b.releaseBlocked(u);
      e.x = 8;
      if (change === 'stale') u.blocking.push(e);
    }
    step();
    assert.deepEqual(starts, change === 'none' ? [[21, 1]] : []);
  }
});

test('an interrupted or replaced life cannot retain ATTACK through its cooldown', () => {
  for (const change of ['early', 'late', 'retreat']) {
    const { step, b, spawn, u, ready, starts } = field();
    const e = spawn();
    step(change === 'early' ? 2 : 19);
    b.kill(e);
    if (change === 'retreat') {
      b.retreat(u);
      assert.ok(b.redeploy(u, { free: true }));
      u.atkCd = 10;
    } else b.applyStatus(u, 'stun', { duration: 0.1 });
    ready();
    step(30 - b.tickCount);
    assert.deepEqual(starts, []);
  }
});

test('the first successful manual visit still defers the next card on the same seat', () => {
  const { step, b, spawn, u, unit, ready, starts } = field({ count: 2 });
  const e = spawn();
  spawn(8);
  step();
  b.kill(e);
  ready(u);
  ready(unit(2));
  step(21);
  assert.deepEqual(starts, [[21, 1]]);
  step(6);
  assert.deepEqual(starts, [[21, 1], [27, 2]]);
});

test('a released last target and hard control on the scan step cannot keep ATTACK alive', () => {
  for (const status of ['stun', 'freeze']) {
    const { step, b, spawn, u, ready, starts } = field();
    step(10);
    const e = spawn();
    step(11);
    assert.ok(u.swing);
    b.kill(e);
    ready();
    b.applyStatus(u, status, { duration: 0.2 });
    step(13);
    assert.deepEqual(starts, []);
    assert.equal(b.errorCount, 0);
  }
});

test('older releases, other modes and S1 do not track this manual condition', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_single_19' }, { skillIndex: 0 }]) {
    const { step, spawn, u } = field(opts);
    spawn();
    step();
    assert.ok(u.swing);
    assert.equal(Object.hasOwn(u, '_attackStateSeq'), false);
  }
});
