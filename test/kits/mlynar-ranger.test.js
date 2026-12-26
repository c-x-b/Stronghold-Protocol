import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ version = 'act3autochess@V3_1_1', grade = 'a', fresh = true, ...opts } = {}) {
  const d = getVersionData(version);
  setGameData(d);
  const h = makeBattle({ data: new DataSource(d), modeId: 'mode_multi_abyss', round: 4, autoFinish: false,
    units: [{ uid: 1, chessId: 'chess_char_4_13_' + grade, skillIndex: 2, row: 10, col: 4, dir: 'RIGHT' }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  const renew = () => { b.retreat(u); assert.ok(b.redeploy(u)); };
  if (fresh) renew();
  const foe = (y, x) => {
    const e = h.spawn('enemy_1251_lysyta', { pos: [10 + y, 4 + x], mods: { speedMul: 0, hpMul: 500 } });
    e.atkCd = 999;
    return e;
  };
  const check = (high) => {
    assert.equal(u.kit.trait.dmgMul(b, u), high ? 1.18 : 1.13);
    assert.equal(u.s.dmgTakenMul, high ? 0.85 : 1);
    assert.equal(u.buffs.filter(x => x.key === 'mlynar:ranger').length, high ? 1 : 0);
    assert.equal(b.errorCount, 0);
  };
  return { ...h, u, renew, foe, check };
}

test('Ranger switches both effects together on checks 2/8/14, using the surrounding tiles', () => {
  for (const grade of ['a', 'b']) {
    const { u, foe, step, check } = field({ grade });
    foe(1, 0);
    foe(-1, 0);
    const e = foe(1.2, 1.2);
    step();
    check(false);
    step();
    check(true);
    e.y = 10;
    e.x = 5.51;
    step(5);
    check(true);
    step();
    check(false);
    assert.equal(u.mem.mlyNear, 2);
    e.x = 5.49;
    step(5);
    check(false);
    step();
    check(true);
  }
});

test('one wide body counts once, a released foe still counts, and skill interruption leaves Ranger attached', () => {
  const { b, u, foe, step, check, renew } = field();
  const e = foe(0, 3);
  e.hitArea = { w: 4.95, h: 2.95, dx: 0, dy: 0 };
  foe(1, 0);
  step(2);
  assert.equal(u.mem.mlyNear, 2);
  check(false);
  assert.ok(u.skill.activate('test', { free: true }));
  step(11);
  const close = foe(0, 0);
  assert.ok(b._checkBlock(close));
  b.releaseBlocked(u);
  u.skill.end('interrupt');
  assert.ok(close.alive && !close.blockedBy);
  step(6);
  check(true);
  const buff = u.findBuff('mlynar:ranger');
  assert.ok(u.skill.activate('test', { free: true }));
  step(11);
  u.skill.end('interrupt');
  step(12);
  assert.ok(u.findBuff('mlynar:ranger') === buff);
  check(true);
  renew();
  check(false);
  step();
  check(false);
  step();
  check(true);
});

test('preparation advances the holder, and moving changes its grid without resetting the timer', () => {
  const { b, u, foe, step, check } = field({ fresh: false });
  assert.equal(u._openingBlock.updates, 73);
  for (let i = 0; i < 3; i++) foe(0, 0);
  step();
  check(true);
  assert.ok(b.moveRedeploy(u, 10, 7));
  step(5);
  check(true);
  step();
  check(false);
});

test('other versions and rulesets retain the legacy radius', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_multi_normal' }]) {
    const { foe, step, check } = field(opts);
    foe(0, 0);
    foe(0, 1);
    const e = foe(1.2, 1.2);
    step(9);
    check(false);
    e.x = 4;
    step(8);
    check(true);
  }
});

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, actual + ' vs ' + expected);

function bigAttack({ count = 2, layers = 27, ...options } = {}) {
  const h = field(options);
  const { b, u, step, foe } = h;
  u.trait.ramp = layers / 20;
  if (layers) b.addBuff(u, { key: 'trait:libratorRamp', mods: { atkPct: u.trait.ramp } });
  else b.removeBuff(u, 'trait:libratorRamp');
  assert.ok(u.skill.activate('test', { free: true }));
  step(11);
  assert.ok(u.skill.active);
  const victims = Array.from({ length: count }, () => foe(0, 1));
  for (const e of victims) e.hp = 1;
  const check = (kills, pending, bonus) => {
    assert.deepEqual([u.mem.mlyKills, u.mem.mlyPending], [kills, pending]);
    close(u.s.atk, u.base.atk * (1 + bonus));
    assert.equal(b.errorCount, 0);
  };
  return { ...h, victims, check };
}

test('BigAttack spends only its own kills on recovery at +36, independently of CD, target loss and unblock', () => {
  const { b, u, step, foe, victims, check } = bigAttack();
  const reflected = foe(0, 0);
  const start = b.tickCount;
  const hits = [];
  b.on('attack', c => { if (c.attacker === u) hits.push(b.tickCount - start); });
  step(17);
  assert.ok(victims.every(e => e.alive));
  step();
  assert.deepEqual(hits, [17]);
  assert.ok(victims.every(e => !e.alive));
  check(0, 2, 2.7);
  b.releaseBlocked(u);
  assert.ok(reflected.alive && !reflected.blockedBy);
  reflected.hp = 1;
  b.dealDamage({ source: reflected, target: u, amount: 1, type: 'true' });
  assert.ok(!reflected.alive);
  u.atkCd = 10;
  step(18);
  check(0, 2, 2.7);
  step();
  check(2, 0, 2.5);
});

test('BigAttack recovery is interrupted once, and an interrupted or empty windup spends nothing', () => {
  for (const action of ['disarm', 'stun', 'cancel', 'empty']) {
    const { b, u, step, victims, check } = bigAttack();
    step(10);
    if (action === 'empty') for (const e of victims) b.kill(e);
    if (action === 'cancel') b.addBuff(u, { key: 'stop', flags: { stun: true } });
    step(10);
    const recovery = action === 'stun' || action === 'disarm';
    if (recovery) {
      check(0, 2, 2.7);
      b.addBuff(u, { key: 'stop', flags: { [action]: true } });
    }
    step();
    check(recovery ? 2 : 0, 0, recovery ? 2.5 : 2.7);
    step(17);
    check(recovery ? 2 : 0, 0, recovery ? 2.5 : 2.7);
  }
});

test('BigAttack closes before the next swing, while a forced attack settles independently', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, step, foe, check } = bigAttack({ grade });
    step(18);
    const forced = foe(0, 1);
    forced.hp = 1;
    b.forceAttack(u, [forced]);
    check(1, 2, 2.6);
    foe(0, 1);
    step(grade === 'a' ? 19 : 17);
    check(3, 0, 2.4);
    assert.ok(u.swing);
  }
});

test('five simultaneous kills clamp at zero, and a skill exit cannot leak a delayed deduction', () => {
  const h = bigAttack({ count: 5, layers: 2 });
  h.step(36);
  h.check(0, 5, 0.2);
  h.step();
  h.check(5, 0, 0);
  for (const action of ['end', 'renew']) {
    const { u, step, renew } = bigAttack();
    step(20);
    if (action === 'renew') renew();
    else u.skill.end('test');
    assert.ok(u.skill.activate('test', { free: true }));
    step(17);
    assert.ok(u.skill.active);
    assert.deepEqual([u.mem.mlyKills, u.mem.mlyPending], [0, 0]);
  }
});

test('other rulesets retain immediate kill settlement', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const { step, check } = bigAttack(opts);
    step(18);
    check(2, 0, 2.5);
  }
});

test('a Kazimierz ally triggering the mark during recovery cannot add a BigAttack kill', () => {
  const { b, u, unit, foe, step, check } = bigAttack({ units: [10, 11].map((row, i) => ({
    uid: i + 1, chessId: 'chess_char_4_13_a', skillIndex: 2, row, col: 4, dir: 'RIGHT',
  })) });
  step(19);
  const e = foe(0, 1);
  e.hp = 5;
  step();
  b.dealDamage({ source: unit(2), target: e, amount: 1, type: 'true', isAttack: true, attackType: 'NORMAL' });
  assert.ok(!e.alive);
  check(0, 2, 2.7);
  step(17);
  check(2, 0, 2.5);
  assert.ok(u.skill.active);
});

test('normal Mlynar grows on personal seconds, retaining fractional time across pulses', () => {
  const { u, step, b } = field();
  let last = 0;
  for (const [update, layers] of [[29, 0], [30, 1], [31, 1], [300, 10], [330, 10], [331, 11], [1231, 40]]) {
    step(update - last);
    close(u.trait.ramp, layers / 20);
    close(u.s.atk, u.base.atk * (1 + layers / 20));
    last = update;
  }
  assert.equal(b.errorCount, 0);
});

test('preparation participates, a move keeps the timer, and a fresh life restarts it', () => {
  const initial = field({ fresh: false });
  assert.equal(initial.u._openingBlock.updates, 73);
  close(initial.u.trait.ramp, 0.1);
  const { b, u, step, renew } = field();
  step(29);
  assert.ok(b.moveRedeploy(u, 11, 4));
  step();
  close(u.trait.ramp, 0.05);
  assert.ok(b.moveRedeploy(u, 10, 4));
  step(30);
  close(u.trait.ramp, 0.1);
  step(29);
  renew();
  step(29);
  close(u.trait.ramp, 0);
  step();
  close(u.trait.ramp, 0.05);
});

test('skipping a pulse in S3 preserves the next growth phase', () => {
  const { u, step } = field();
  step(18);
  assert.ok(u.skill.activate('test', { free: true }));
  step(11);
  assert.ok(u.skill.active);
  step(2);
  close(u.trait.ramp, 0);
  u.skill.end('test');
  step(28);
  close(u.trait.ramp, 0);
  step();
  close(u.trait.ramp, 0.05);
});

test('gold still starts at +100% and other rulesets do not grow during preparation', () => {
  for (const options of [{ grade: 'b' }, { round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const { u } = field({ fresh: false, ...options });
    close(u.trait.ramp, options.grade ? 1 : 0);
  }
});

test('S2 can still retain the accumulated ramp after a kill', () => {
  const { u, step, b, foe } = field({ units: [{ uid: 1, chessId: 'chess_char_4_13_a', skillIndex: 1, row: 10, col: 4 }] });
  step(60);
  close(u.trait.ramp, 0.1);
  assert.ok(u.skill.activate('test', { free: true }));
  step(20);
  assert.ok(u.skill.active);
  const e = foe(0, 1);
  e.hp = 1;
  b.forceAttack(u, [e]);
  assert.ok(!e.alive);
  u.skill.end('test');
  close(u.trait.ramp, 0.1);
  step(10);
  close(u.trait.ramp, 0.15);
});

test('normal S3 counts one minimum stack on entry only and can spend that bonus to zero', () => {
  for (const layers of [0, 1, 39, 40]) {
    const { b, u, step, check } = bigAttack({ layers, count: 1 });
    close(u.trait.ramp, layers / 20);
    const bonus = Math.max(layers, 1) / 10;
    check(0, 0, bonus);
    step(36);
    check(0, 1, bonus);
    step();
    check(1, 0, bonus - 0.1);
    u.skill.end('test');
    close(u.s.atk, u.base.atk);
    assert.ok(!u.findBuff('mlynar:traitUp'));
    assert.equal(b.errorCount, 0);
  }
});

test('S3 does not grant a minimum stack on gold or outside regulation', () => {
  for (const opts of [{ grade: 'b' }, { round: 14 }, { version: 'act3autochess@V3_1' }]) {
    const { u } = bigAttack({ ...opts, layers: 0 });
    assert.ok(!u.findBuff('mlynar:traitUp'));
  }
});
