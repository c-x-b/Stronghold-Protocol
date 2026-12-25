import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chessRec, makeBattle, checkInvariants } from '../helpers/battleHarness.js';
import { FIXED_STEP } from '../../server/sim/constants.js';
import { DataSource, getDefaultSource } from '../../server/sim/simdata.js';
import { unitTuple } from '../../server/sim/snapshot.js';

const current = 'act3autochess@V3_1_1';
const modeId = 'mode_multi_abyss';
const [time, attack, hurt] = ['INCREASE_WITH_TIME', 'INCREASE_WHEN_ATTACK', 'INCREASE_WHEN_TAKEN_DAMAGE'];
function wave({ version = current, round = 4, units, setup, ...opts } = {}) {
  const rows = units ?? [{ row: 10, col: 4 }];
  const chess = {}, entries = rows.map(({ row, col, spType = time, rate = 1, skill, ...unit }, j) => {
    const id = 'sp_test_' + j;
    chess[id] = chessRec({ id, skill: { spCost: 40, initSp: 4, spType, ...skill }, stats: { spRecovery: rate } });
    return { chessId: id, row, col, uid: j + 1, ...unit };
  });
  const data = new DataSource({ config: { version: { id: version } }, chess }, getDefaultSource());
  const h = makeBattle({ modeId, round, data, units: entries, setup, autoFinish: false, ...opts });
  h.b.start();
  assert.equal(h.b.errorCount, 0);
  return h;
}
function sp(h, j, expected) {
  const { spTotal, spProgress } = h.unit('sp_test_' + j).skill;
  // These fixtures all start with whole points and run for less than four seconds.
  assert.equal(spTotal, Math.floor(expected), 'granted SP in slot ' + j);
  assert.ok(Math.abs(spTotal + spProgress - expected) < 0.00001, 'visible progress in slot ' + j);
}

test('regular multiplayer: initial natural SP follows column and row order, including non-time operators in the count', () => {
  const h = wave({ units: [
    { row: 10, col: 8, skill: { initSp: 5 } }, { row: 11, col: 6 }, { row: 12, col: 6 },
    { row: 9, col: 4, spType: attack }, { row: 9, col: 6 }, { row: 10, col: 9, spType: hurt },
  ] });
  sp(h, 0, 5 + 53 / 30);
  sp(h, 1, 4 + 63 / 30);
  sp(h, 2, 4 + 68 / 30);
  sp(h, 3, 4);
  sp(h, 4, 4 + 58 / 30);
  sp(h, 5, 4);
  assert.equal(h.b.tickCount, 0);
  assert.equal(h.b.time, 0);
  assert.equal(h.hooksOf('skillStart').length, 0);
  const dp = h.b.players[0].dp;
  h.b.start();
  assert.equal(h.b.players[0].dp, dp);
  sp(h, 2, 4 + 68 / 30);
  h.step();
  sp(h, 2, 4 + 69 / 30);
  checkInvariants(h.b);
});

test('the update that unlocks DP still counts for natural SP, exactly once before tick zero', () => {
  const h = wave({ round: 2, units: [
    { row: 10, col: 3, spType: attack }, { row: 10, col: 4, spType: hurt },
    { row: 10, col: 5, skill: { initSp: 4, spCost: 6 } },
  ] });
  const skill = h.unit('sp_test_2').skill;
  // Deployed ten updates after the first operator. The unlock follows update 67.
  sp(h, 2, 4 + 57 / 30);
  assert.equal(h.b.tickCount, 0);
  h.step(2);
  assert.equal(skill.ready, false);
  h.step();
  assert.equal(skill.ready, true);
  assert.equal(skill.activations, 0);
});

test('opening recovery respects round, rate, time gain hooks, charge rollover and the cap', () => {
  let ticks = 0;
  const h = wave({ round: 1, units: [
    { row: 10, col: 3, rate: 1.5 }, { row: 10, col: 4, skill: { spCost: 5, maxChargeTime: 2 } },
    { row: 10, col: 5, skill: { spCost: 5 } }, { row: 10, col: 6 },
  ], setup(b) {
    b.on('spGain', (v) => {
      if (v.unit.uid === 4 && v.reason === 'time') { ticks++; v.amount *= 0.5; }
    });
  } });
  sp(h, 0, 4 + 64 * 1.5 / 30);
  sp(h, 1, 4 + 59 / 30);
  assert.equal(h.unit('sp_test_1').skill.charges, 1);
  sp(h, 2, 5);
  assert.equal(ticks, 49);
  sp(h, 3, 4 + 49 * 0.5 / 30);
  sp(wave({ round: 13 }), 0, 4 + 100 / 30);
});

test('no natural SP through an initial lock, no charge on a second deployment, and no countdown on the battle clock', () => {
  const h = wave({ units: [{ row: 10, col: 4 }, { row: 10, col: 5 }], setup(b) {
    b.on('deploy', ({ unit, initial }) => {
      if (initial && unit.uid === 1) b.addBuff(unit, { key: 'held', flags: { noSp: true }, duration: 1 });
    });
  } });
  const u = h.unit('sp_test_1');
  sp(h, 0, 4);
  sp(h, 1, 4 + 68 / 30);
  assert.ok(h.unit('sp_test_0').findBuff('held'));
  h.b.kill(u);
  assert.ok(h.b.redeploy(u));
  sp(h, 1, 4);
});

test('initial SP is unchanged outside the observed mode, version and rounds', () => {
  for (const opts of [{ round: 0 }, { round: 14 }, { round: 1.5 }, { kind: 'unite' }, { kind: 'boss' }, { kind: 'hidden' },
    { modeId: 'mode_multi_normal' }, { modeId: 'mode_single_abyss' }, { version: 'act3autochess@V3_1' },
    { version: 'act2autochess' }, { version: 'act1autochess' }]) sp(wave(opts), 0, 4);
});

test('opening operator order ignores an intervening token and a failed deployment', () => {
  let token;
  const h = wave({ units: [
    { row: 10, col: 4 }, { row: 10, col: 4 }, { row: 10, col: 6 },
  ], setup(b) {
    b.on('deploy', ({ unit, initial }) => {
      if (initial && unit.uid === 1) token = b.spawnToken(unit, 'token_10028_vigil_wolf', 12, 4, {
        def: { name: 'opening token', stats: { maxHp: 1000, atk: 0, blockCnt: 0 } },
      });
    });
  } });
  assert.ok(token?.deployed);
  assert.equal(h.unit('sp_test_1').deployed, false);
  sp(h, 0, 4 + 73 / 30);
  sp(h, 2, 4 + 68 / 30);
});

test('the board size includes summon pieces but a failed deployment adds no wait', () => {
  for (const count of [13, 14]) {
    let elapsed = 0, onArrival;
    const units = [{ row: 12, col: 3 }, { row: 12, col: 3 }, { row: 11, col: 3 }];
    for (let i = 0; i < count - 3; i++) units.push({
      kind: 'token', ownerUid: 1, row: 12 - i % 4, col: 4 + Math.floor(i / 4),
      def: { name: 'board token', stats: { maxHp: 100, atk: 0, blockCnt: 0 } },
    });
    const h = wave({ round: 1, units, setup(b) {
      b.on('spGain', (v) => { if (v.unit.uid === 1 && v.reason === 'time') elapsed++; });
      b.on('deploy', ({ unit }) => { if (unit.uid === 3) onArrival = elapsed; });
    } });
    const gap = count === 13 ? 5 : 4;
    assert.equal(h.unit('sp_test_1').deployed, false);
    assert.equal(onArrival, gap);
    assert.equal(elapsed, 64);
    sp(h, 2, 4 + (64 - gap) / 30);
  }
});

test('later deploy hooks affect only subsequent opening updates', () => {
  const observations = [];
  const h = wave({ round: 2, units: [{ row: 11, col: 4 }, { row: 10, col: 4 }], setup(b) {
    b.on('spGain', (v) => { if (v.reason === 'time') observations.push(v.unit.uid); });
    b.on('deploy', ({ unit }) => {
      if (unit.uid === 2) b.on('spGain', (v) => { if (v.unit.uid === 1) v.amount = 0; });
    });
  } });
  assert.deepEqual(observations.slice(0, 9), [1, 1, 1, 1, 1, 1, 2, 1, 2]);
  sp(h, 0, 4 + 5 / 30);
  sp(h, 1, 4 + 62 / 30);
});

test('a deployment skill holds SP including the tick of interruption, and its timer is not advanced', () => {
  for (const interrupt of [false, true]) {
    const h = wave({
      units: [{ row: 10, col: 4, skill: { initSp: 4, spCost: 4 } }],
      kits: { sp_test_0: () => ({ skill: { kind: 'duration', activateOnDeploy: true, duration: 4, trigger: 'NEVER' } }) },
      setup(b) {
        if (interrupt) b.on('deploy', ({ unit }) => unit.skill.end('interrupted'));
      },
    });
    const sk = h.unit('sp_test_0').skill;
    assert.equal(sk.active, !interrupt);
    assert.equal(sk.activations, 1);
    if (!interrupt) assert.equal(sk.timeLeft, 4);
    sp(h, 0, 0);
    h.step();
    sp(h, 0, 0);
    h.step();
    sp(h, 0, interrupt ? 1 / 30 : 0);
  }
});

test('carry is preserved and a non-lethal retreat stops opening recovery', () => {
  let recovered = 0;
  const h = wave({
    units: [{ row: 10, col: 4, carryState: { sp: 7 } }, { row: 10, col: 5 }, { row: 10, col: 6 }],
    setup(b) {
      b.on('spGain', (c) => {
        if (c.unit.uid !== 2 || c.reason !== 'time') return;
        if (++recovered === 3) {
          c.amount = 0;
          b.retreat(c.unit);
        }
      });
    },
  });
  assert.equal(recovered, 3);
  assert.equal(h.unit('sp_test_1').deployed, false);
  sp(h, 0, 7);
  sp(h, 2, 4 + 63 / 30);
});

test('full SP from the countdown cannot start a skill until the first regular combat check', () => {
  const h = wave({
    units: [{ row: 10, col: 4, skill: { initSp: 4, spCost: 5, skillType: 'AUTO' } }],
    kits: { sp_test_0: () => ({ skill: { kind: 'duration', trigger: 'SP_FULL' } }) },
  });
  const sk = h.unit('sp_test_0').skill;
  assert.equal(sk.ready, true);
  assert.equal(sk.activations, 0);
  h.step();
  assert.equal(sk.activations, 1);
});

test('battleStart sees each opening charge once, including an operator with only carried HP', () => {
  let seen;
  const h = wave({
    units: [{ row: 10, col: 4, carryState: { hpPct: 0.5 } }],
    setup(b) {
      b.on('battleStart', () => { seen = b.allyUnits[0].skill.spTotal; });
    },
  });
  sp(h, 0, 4 + 73 / 30);
  assert.equal(seen, h.unit('sp_test_0').skill.spTotal);
  assert.equal(h.unit('sp_test_0').hpRatio, 0.5);
});

test('a replacement during an opening gain inherits neither that tick nor the remaining recovery', () => {
  let gains = 0;
  const h = wave({
    units: [{ row: 10, col: 4 }, { row: 10, col: 5 }],
    setup(b) {
      b.on('spGain', (c) => {
        if (c.reason !== 'time' || ++gains !== 2) return;
        for (const u of b.allyUnits) {
          b.kill(u);
          b.redeploy(u);
        }
      });
    },
  });
  assert.equal(gains, 2);
  for (const u of h.b.allyUnits) assert.ok(u.alive && u.deployed);
  sp(h, 0, 4);
  sp(h, 1, 4);
});

test('fixed time SP retains the timer residual across grants and only spends completed points', () => {
  const h = wave();
  const sk = h.unit('sp_test_0').skill;
  sk.reset();
  let elapsed = 0;
  for (const [tick, granted] of [[29, 0], [30, 1], [299, 9], [300, 10], [330, 10], [331, 11],
    [540, 17], [541, 18], [660, 21], [661, 22]]) {
    h.step(tick - elapsed);
    elapsed = tick;
    assert.equal(sk.spTotal, 4 + granted, 'after update ' + tick);
  }
  checkInvariants(h.b);
});

test('a partly filled bar cannot pay for an activation and explicit gains keep their fractions', () => {
  const h = wave();
  const u = h.unit('sp_test_0'), sk = u.skill;
  sk.reset();
  sk.setSpTotal(39);
  h.step(20);
  assert.equal(unitTuple(u, h.b.time)[5], 39.7);
  assert.equal(sk.spTotal, 39);
  sk.gainSp(0.5, 'talent');
  assert.equal(sk.spTotal, 39.5);
  assert.equal(sk.ready, false);
  sk.gainSp(0.5, 'skill');
  assert.equal(sk.ready, true);
  assert.equal(sk.spProgress, 0);
  h.step(15);
  sk.setSpTotal(1);
  h.step(9);
  assert.equal(sk.spTotal, 1);
  h.step();
  assert.equal(sk.spTotal, 2);
});

test('a rate change preserves elapsed seconds while a stop pauses and a zero rate invalidates the timer', () => {
  const h = wave();
  const u = h.unit('sp_test_0'), sk = u.skill;
  sk.reset();
  h.step(10);
  h.b.addBuff(u, { key: 'stop', flags: { noSp: true } });
  h.b.addBuff(u, { key: 'boost', mods: { spRecoveryFlat: 1 } });
  h.step(30);
  assert.equal(sk.spTotal, 4);
  assert.ok(Math.abs(sk.spProgress - 2 / 3) < 0.00001);
  h.b.removeBuff(u, 'stop');
  h.step(4);
  assert.equal(sk.spTotal, 4);
  h.step();
  assert.equal(sk.spTotal, 5);
  h.step(10);
  h.b.addBuff(u, { key: 'zero', mods: { spRecoveryFlat: -2 } });
  h.step();
  assert.equal(sk.spProgress, 0);
  h.b.removeBuff(u, 'zero');
  h.step(14);
  assert.equal(sk.spTotal, 5);
  h.step();
  assert.equal(sk.spTotal, 6);
});

test('a rate modifier updates the bar immediately without spending or advancing time', () => {
  const h = wave();
  const u = h.unit('sp_test_0'), sk = u.skill;
  sk.reset();
  h.step(10);
  h.b.addBuff(u, { key: 'boost', mods: { spRecoveryFlat: 1 } });
  assert.equal(unitTuple(u, h.b.time)[5], 4.7);
  sp(h, 0, 4 + 2 / 3);
  h.b.addBuff(u, { key: 'boost', refresh: 'extend', mods: { spRecoveryMul: 1.5 } });
  sp(h, 0, 4.5);
  h.b.addBuff(u, { key: 'boost', refresh: 'stack', maxStacks: 2 });
  sp(h, 0, 4.75);
  h.b.addBuff(u, { key: 'boost', mods: { atkFlat: 10 } });
  sp(h, 0, 4 + 1 / 3);
  h.step(19);
  assert.equal(sk.spTotal, 4);
  h.step();
  assert.equal(sk.spTotal, 5);
});

test('two changes between updates settle only the old period, without another time hook', () => {
  for (const n of [14, 15, 20]) {
    const h = wave();
    const u = h.unit('sp_test_0'), sk = u.skill;
    sk.reset();
    h.step(n);
    let calls = 0;
    h.b.on('spGain', () => { calls++; });
    h.b.addBuff(u, { key: 'boost', mods: { spRecoveryMul: 2 } });
    assert.equal(sk.spTotal, 4);
    // Refreshing this key leaves the rate unchanged.
    h.b.addBuff(u, { key: 'boost', mods: { spRecoveryMul: 2 } });
    assert.equal(sk.spTotal, 4);
    h.b.removeBuff(u, 'boost');
    // At 15 steps there are still 2048 Q32 units left, inside the readiness tolerance.
    sp(h, 0, n === 14 ? 4 + n / 30 : 5);
    assert.equal(calls, 0);
    h.step();
    assert.equal(calls, 1);
    sp(h, 0, n === 14 ? 4.5 : 5 + 1 / 30);
    checkInvariants(h.b);
  }
});

test('rate changes leave max HP lazy through a due point, including under older rules', () => {
  for (const [opts, gain] of [[{}, 1], [{ version: 'act3autochess@V3_1' }, 0], [{ round: 14 }, 0]]) {
    const h = wave(opts);
    const u = h.unit('sp_test_0'), sk = u.skill;
    sk.reset();
    h.step(20);
    const max = u.s.maxHp, before = sk.sp;
    u.hp = max / 2;
    h.b.addBuff(u, { key: 'boost', mods: { spRecoveryFlat: 1, hpPct: 1 } });
    assert.equal(u.hp, max / 2);
    u.hp += 10;
    h.b.addBuff(u, { key: 'boost', mods: { hpPct: 1 } });
    assert.equal(u.hp, max / 2 + 10);
    assert.equal(sk.sp, before + gain);
    assert.equal(u.s.maxHp, max * 2);
    assert.equal(u.hp, max + 20);
    checkInvariants(h.b);
  }
});

test('a due point uses the new cost and noSp flag without resolving pending HP changes', () => {
  for (const noSp of [false, true]) {
    const h = wave();
    const u = h.unit('sp_test_0'), sk = u.skill;
    sk.reset();
    h.step(20);
    h.b.addBuff(u, { key: 'boost', mods: { spRecoveryFlat: 1 } });
    const max = u.s.maxHp;
    h.b.addBuff(u, { key: 'boost', mods: { hpPct: 1, spCostFlat: -35 }, flags: { noSp } });
    assert.equal(u.hp, max);
    assert.equal(sk.sp, noSp ? 4 : 5);
    assert.equal(sk.ready, !noSp);
    assert.equal(sk.spCost, 5);
    assert.equal(u.hp, max * 2);
    checkInvariants(h.b);
  }
});

test('a rate change checks the new total SP cap even before charges are rebuilt', () => {
  for (const [maxChargeTime, cost] of [[1, 4], [1, 3], [2, 2], [2, 4]]) {
    const h = wave({ units: [{ row: 10, col: 4, skill: { maxChargeTime } }] });
    const u = h.unit('sp_test_0'), sk = u.skill;
    sk.reset();
    h.step(20);
    h.b.addBuff(u, { key: 'boost', mods: { spRecoveryFlat: 1 } });
    assert.equal(sk.charges, 0);
    h.b.addBuff(u, { key: 'boost', mods: { spCostFlat: cost - 40 } });
    if (maxChargeTime * cost > 4) {
      // One charge at the new cost, still room for a second.
      sp(h, 0, 5);
      continue;
    }
    // Reopen the bar without resetting the timer. The due half second was kept.
    h.b.removeBuff(u, 'boost');
    sk.setSpTotal(4);
    sp(h, 0, 4.5);
    h.step(14);
    assert.equal(sk.spTotal, 4);
    h.step();
    assert.equal(sk.spTotal, 5);
  }
});

test('a stopped or full timer changes periods without collecting a due point', () => {
  for (const full of [false, true]) {
    const h = wave();
    const u = h.unit('sp_test_0'), sk = u.skill;
    sk.reset();
    h.step(20);
    if (full) sk.setSpTotal(40);
    else h.b.addBuff(u, { key: 'held', flags: { noSp: true } });
    h.b.addBuff(u, { key: 'boost', mods: { spRecoveryFlat: 1 } });
    h.b.removeBuff(u, 'boost');
    assert.equal(sk.spTotal, full ? 40 : 4);
    if (full) sk.setSpTotal(4);
    else h.b.removeBuff(u, 'held');
    // The short period capped elapsed time at half a second.
    sp(h, 0, 4.5);
    h.step(14);
    assert.equal(sk.spTotal, 4);
    h.step();
    assert.equal(sk.spTotal, 5);
  }
});

test('a transient zero rate drops elapsed time after settling any previously due point', () => {
  for (const due of [false, true]) {
    const h = wave();
    const u = h.unit('sp_test_0'), sk = u.skill;
    sk.reset();
    h.step(20);
    if (due) h.b.addBuff(u, { key: 'boost', mods: { spRecoveryFlat: 1 } });
    h.b.addBuff(u, { key: 'zero', mods: { spRecoveryMul: 0 } });
    const expected = due ? 5 : 4;
    sp(h, 0, expected);
    h.b.removeBuff(u, 'boost');
    h.b.removeBuff(u, 'zero');
    h.step(29);
    assert.equal(sk.spTotal, expected);
    h.step();
    assert.equal(sk.spTotal, expected + 1);
  }
});

test('expiry settles before its callback and an immediate redeployment starts fresh', () => {
  const h = wave();
  const u = h.unit('sp_test_0'), sk = u.skill;
  sk.reset();
  h.step(20);
  let atExpiry;
  h.b.addBuff(u, { key: 'boost', duration: FIXED_STEP, mods: { spRecoveryFlat: 1 }, onExpire() {
    atExpiry = sk.spTotal;
    h.b.retreat(u);
    h.b.redeploy(u);
  } });
  h.step();
  assert.equal(atExpiry, 5);
  sp(h, 0, 4 + 1 / 30);
  assert.deepEqual(h.b.errors, []);
});

test('conditional time hooks keep sampling the effective rate once per eligible step', () => {
  const h = wave();
  const u = h.unit('sp_test_0'), sk = u.skill;
  sk.reset();
  let calls = 0;
  h.b.on('spGain', (ctx) => {
    if (ctx.reason !== 'time') return;
    calls++;
    ctx.amount *= 2;
  });
  h.step(10);
  h.b.addBuff(u, { key: 'boost', mods: { spRecoveryFlat: 2 } });
  h.b.removeBuff(u, 'boost');
  sp(h, 0, 4 + 2 / 3);
  h.step(5);
  assert.equal(sk.spTotal, 5);
  assert.equal(calls, 15);
});

test('a cancelled time hook cannot pay itself by changing the rate during the request', () => {
  const h = wave();
  const u = h.unit('sp_test_0'), sk = u.skill;
  sk.reset();
  h.step(20);
  h.b.on('spGain', (ctx) => {
    h.b.addBuff(u, { key: 'boost', mods: { spRecoveryFlat: 1 } });
    h.b.removeBuff(u, 'boost');
    ctx.amount = 0;
  }, { once: true });
  h.step();
  sp(h, 0, 4 + 2 / 3);
  h.step();
  sp(h, 0, 4.7);
  h.b.addBuff(u, { key: 'boost', mods: { spRecoveryFlat: 1 } });
  h.b.removeBuff(u, 'boost');
  sp(h, 0, 5);
  assert.deepEqual(h.b.errors, []);
});

test('a rate pulse between steps does not change continuous recovery outside the fixed timer', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { kind: 'unite' }]) {
    const h = wave(opts);
    const u = h.unit('sp_test_0');
    h.step(20);
    const before = u.skill.spTotal;
    h.b.addBuff(u, { key: 'boost', mods: { spRecoveryFlat: 1 } });
    h.b.removeBuff(u, 'boost');
    assert.equal(u.skill.spTotal, before);
    h.step();
    assert.equal(u.skill.spTotal, before + h.b.dt);
  }
});

test('one fast update may grant multiple points, and redeployment resets the partial period', () => {
  const h = wave({ units: [{ row: 10, col: 4, rate: 75 }] });
  const u = h.unit('sp_test_0');
  u.skill.reset();
  h.step();
  sp(h, 0, 6.5);
  h.b.retreat(u);
  assert.ok(h.b.redeploy(u));
  sp(h, 0, 4);
  h.step();
  sp(h, 0, 6.5);
});

test('a retreat on the grant tick cannot transfer that point or the elapsed period to the new deployment', () => {
  const h = wave();
  const u = h.unit('sp_test_0'), seq = u.deploySeq;
  u.skill.reset();
  h.step(29);
  h.b.on('spGain', (v) => {
    if (v.reason === 'time' && u.deploySeq === seq) {
      h.b.retreat(u);
      h.b.redeploy(u);
    }
  });
  h.step();
  assert.ok(u.deployed && u.deploySeq !== seq);
  sp(h, 0, 4);
  h.step(29);
  sp(h, 0, 4 + 29 / 30);
  h.step();
  sp(h, 0, 5);
  checkInvariants(h.b);
});

test('other rulesets retain their continuous recovery', () => {
  for (const args of [{ version: 'act3autochess@V3_1' }, { kind: 'unite' }, { modeId: 'mode_single_abyss' }]) {
    const h = wave(args);
    h.step();
    assert.equal(h.unit('sp_test_0').skill.spTotal, 4 + h.b.dt);
  }
});
