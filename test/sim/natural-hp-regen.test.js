import { after, test } from 'node:test';
import assert from 'node:assert/strict';

import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { Battle } from '../../server/sim/Battle.js';
import { installContent } from '../../server/sim/content/index.js';
import { FIXED_STEP } from '../../server/sim/constants.js';
import { Q32_EPSILON, Q32_ONE, fpPeriodFromRate } from '../../server/sim/periodicTimer.js';
import { checkInvariants } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function makeRegBattle(overrides = {}) {
  const raw = getVersionData(overrides.version ?? 'act3autochess@V3_1_1');
  setGameData(raw);
  const units = overrides.units ?? [{ chessId: 'chess_char_1_01_a', row: 9, col: 4 }];
  const b = new Battle({
    kind: overrides.kind ?? 'normal',
    modeId: overrides.modeId ?? 'mode_multi_abyss',
    round: overrides.round ?? 4,
    data: new DataSource(raw),
    stageId: overrides.stageId ?? 'act3autochess_m04',
    autoFinish: false,
    timeLimit: 300,
    seed: 1,
    flags: { dpInit: 50, dpPerSec: 1, dpMax: 99, ...(overrides.flags || {}) },
    players: [{ playerId: 'p1', seat: 1, units }],
  });
  installContent(b);
  b.start();
  return b;
}

test('natural HP regen pays integer increments via Q32 PrecisePeriodicTimer (75/s -> +2 then +3)', () => {
  const b = makeRegBattle();
  const u = b.allyUnits[0];
  b.addBuff(u, { key: 'regen75', mods: { hpRegen: 75 } });
  assert.equal(u._hpRegenTimer.period, 57266231);

  const startHp = u.s.maxHp - 1000;
  u.hp = startHp;

  b.step();
  assert.equal(u.hp - startHp, 2);
  b.step();
  assert.equal(u.hp - startHp, 5);
  checkInvariants(b);
});

test('1/s natural HP regen pays integers at updates 30, 300 and 331', () => {
  const b = makeRegBattle();
  const u = b.allyUnits[0];
  b.addBuff(u, { key: 'regen1', mods: { hpRegen: 1 } });
  const startHp = u.s.maxHp - 500;
  u.hp = startHp;

  for (let i = 1; i <= 29; i++) {
    b.step();
    assert.equal(u.hp, startHp);
  }
  b.step(); // update 30
  assert.equal(u.hp, startHp + 1);

  for (let i = 31; i <= 299; i++) b.step();
  assert.equal(u.hp, startHp + 9);
  b.step(); // update 300
  assert.equal(u.hp, startHp + 10);

  for (let i = 301; i <= 330; i++) b.step();
  assert.equal(u.hp, startHp + 10);
  b.step(); // update 331
  assert.equal(u.hp, startHp + 11);
  checkInvariants(b);
});

test('full-HP unit keeps HP regen timer phase running across updates', () => {
  const b = makeRegBattle();
  const u = b.allyUnits[0];
  b.addBuff(u, { key: 'regen75', mods: { hpRegen: 75 } });
  assert.equal(u.hp, u.s.maxHp);

  // Step 1 while full HP advances the timer without exceeding maxHp.
  b.step();
  assert.equal(u.hp, u.s.maxHp);

  // Damage before step 2: step 2 pays +3 (phase preserved from step 1), not +2.
  const damaged = u.s.maxHp - 100;
  u.hp = damaged;
  b.step();
  assert.equal(u.hp - damaged, 3);
  checkInvariants(b);
});

test('rate changes preserve elapsed time, settle due recovery with 0 dt, and clear elapsed on 0 rate', () => {
  const b = makeRegBattle();
  const u = b.allyUnits[0];
  b.addBuff(u, { key: 'base1', mods: { hpRegen: 1 } });
  const startHp = u.s.maxHp - 100;
  u.hp = startHp;

  // Advance 15 updates at 1/s (~0.5 s elapsed).
  for (let i = 1; i <= 15; i++) b.step();
  assert.equal(u.hp, startHp);

  // Accelerate to 2/s (period 0.5 s): elapsed leaves remaining = 2048 < EPSILON,
  // due on the next settle/update without paying on the acceleration itself.
  b.addBuff(u, { key: 'boost1', mods: { hpRegen: 1 } });
  assert.equal(u.hp, startHp);
  assert.equal(u._hpRegenTimer.remaining, 2048);

  // Dropping back to 1/s before the next update settles the due short period (+1 HP)
  // and keeps the residual in the restored 1 s period (remaining = Q32_ONE + 2048).
  b.removeBuff(u, 'boost1');
  assert.equal(u.hp, startHp + 1);
  assert.equal(u._hpRegenTimer.remaining, Q32_ONE + 2048);

  // Dropping rate to 0 invalidates the timer and wipes elapsed time.
  for (let i = 1; i <= 15; i++) b.step();
  b.removeBuff(u, 'base1');
  assert.equal(u._hpRegenTimer.valid, false);
  b.step();
  assert.equal(u.hp, startHp + 1);

  // Re-adding 1/s starts fresh from a full 1 s period (30 updates).
  b.addBuff(u, { key: 'base1', mods: { hpRegen: 1 } });
  for (let i = 1; i <= 29; i++) {
    b.step();
    assert.equal(u.hp, startHp + 1);
  }
  b.step();
  assert.equal(u.hp, startHp + 2);
  checkInvariants(b);
});

test('hpRegen ignores healFree/healingTakenMul, responds to hpRegenMul and maxHp changes with hpRegenRatio', () => {
  const b = makeRegBattle();
  const u = b.allyUnits[0];
  b.addBuff(u, { key: 'debuff', mods: { healingTakenMul: 0.5, hpRegenMul: 0.5 }, flags: { healFree: true } });
  b.addBuff(u, { key: 'regen150', mods: { hpRegen: 150 } }); // effective 75/s
  assert.equal(u._hpRegenTimer.period, 57266231);

  const startHp = u.s.maxHp - 500;
  u.hp = startHp;
  b.step();
  assert.equal(u.hp - startHp, 2);
  b.step();
  assert.equal(u.hp - startHp, 5);

  // maxHp buff updates hpRegenRatio timer without forcing an immediate hpRecalc when due === 0.
  const b2 = makeRegBattle();
  const u2 = b2.allyUnits[0];
  b2.addBuff(u2, { key: 'ratio', mods: { hpRegenRatio: 0.05 } });
  const pBefore = u2._hpRegenTimer.period;
  b2.addBuff(u2, { key: 'hpUp', mods: { hpPct: 1 } });
  assert.ok(u2._hpRegenTimer.period < pBefore);
  assert.equal(u2._dirty, true);
  checkInvariants(b);
  checkInvariants(b2);
});

test('fpPeriodFromRate rejects tiny/invalid/overflow rates and redeploy resets HP regen timer', () => {
  assert.equal(fpPeriodFromRate(0), 0);
  assert.equal(fpPeriodFromRate(-5), 0);
  assert.equal(fpPeriodFromRate(NaN), 0);
  assert.equal(fpPeriodFromRate(Infinity), 0);
  assert.equal(fpPeriodFromRate(Q32_EPSILON / Q32_ONE), 0);
  assert.equal(fpPeriodFromRate(1e12), 0);
  assert.equal(fpPeriodFromRate(1e300), 0);
  assert.equal(fpPeriodFromRate(75), 57266231);

  const b = makeRegBattle();
  const u = b.allyUnits[0];
  u.base.respawnTime = 0;
  u.base.cost = 0;
  b.addBuff(u, { key: 'regen1', mods: { hpRegen: 1 }, persist: true });
  for (let i = 1; i <= 20; i++) b.step();
  assert.ok(u._hpRegenTimer.remaining < Q32_ONE / 2);

  b.retreat(u, { reason: 'manual' });
  u.respawnAt = 0;
  b.step(); // t20: card becomes READY on Deck phase, before first t21 scan
  assert.equal(u.alive, false);
  b.step(); // t21: redeploys on first ordinary scan with fresh full HP regen period
  assert.equal(u.alive, true);
  assert.ok(u._hpRegenTimer.remaining > Q32_ONE / 2);
  checkInvariants(b);
});

test('enemy natural HP regen initializes eagerly, pays integers, and honours hpRegenMul', () => {
  const b = makeRegBattle({ units: [] });
  const e = b.spawnEnemy('enemy_1043_zomsbr', { pos: [9, 6] }); // base hpRecoveryPerSec 80
  assert.equal(e._hpRegenTimer.valid, true);
  assert.equal(e._hpRegenTimer.period, fpPeriodFromRate(80));
  const startHp = e.s.maxHp - 500;
  e.hp = startHp;

  b.step(); // 80/s -> floor((143165440 + 42949) / 53687091) = 2
  assert.equal(e.hp - startHp, 2);
  b.step(); // total 5 after 2 steps
  assert.equal(e.hp - startHp, 5);

  b.addBuff(e, { key: 'cut', mods: { hpRegenMul: 0.5 } }); // 40/s
  assert.equal(e._hpRegenTimer.period, fpPeriodFromRate(40));
  checkInvariants(b);

  // Non-regulation control: enemy_1043_zomsbr keeps fractional 80/30 per step.
  const bNon = makeRegBattle({ round: 14, units: [] });
  const eNon = bNon.spawnEnemy('enemy_1043_zomsbr', { pos: [9, 6] });
  assert.equal(eNon._hpRegenTimer, null);
  const startNon = eNon.s.maxHp - 500;
  eNon.hp = startNon;
  bNon.step();
  assert.ok(Math.abs((eNon.hp - startNon) - (80 / 30)) < 1e-9);
});

test('expiring regen buff settles due HP before onExpire and stops regenerating on expiry tick', () => {
  const b = makeRegBattle();
  const u = b.allyUnits[0];
  let hpAtExpire = null;
  b.addBuff(u, { key: 'base1', mods: { hpRegen: 1 } });
  const startHp = u.s.maxHp - 100;
  u.hp = startHp;

  // Advance 15 updates at 1/s, then add a 1-step (FIXED_STEP) +1/s buff so remaining becomes 2048 (< EPSILON).
  for (let i = 1; i <= 15; i++) b.step();
  b.addBuff(u, {
    key: 'shortBoost',
    duration: FIXED_STEP,
    mods: { hpRegen: 1 },
    onExpire: ({ unit }) => { hpAtExpire = unit.hp; },
  });
  assert.equal(u.hp, startHp);

  // On next step, shortBoost expires in _tickBuffs -> _onHpRegenChanged settles +1 BEFORE onExpire,
  // then natural regen runs at 1/s with remaining = Q32_ONE + 2048 - H (no second point).
  b.step();
  assert.equal(hpAtExpire, startHp + 1);
  assert.equal(u.hp, startHp + 1);
  checkInvariants(b);
});

test('re-entrant heal hook during 0-dt settle neither restores stale rate nor clobbers immediate redeploy', () => {
  // Case A: heal listener adds a +74/s regen buff during 0-dt settle -> outer call must keep 75/s.
  const b = makeRegBattle();
  const u = b.allyUnits[0];
  b.addBuff(u, { key: 'base1', mods: { hpRegen: 1 } });
  u.hp = u.s.maxHp - 100;
  for (let i = 1; i <= 15; i++) b.step();
  b.addBuff(u, { key: 'boost1', mods: { hpRegen: 1 } }); // remaining = 2048 < EPSILON

  let fired = false;
  b.on('heal', ({ target }) => {
    if (!fired && target === u) {
      fired = true;
      b.addBuff(u, { key: 'hook74', mods: { hpRegen: 74 } });
    }
  });
  b.removeBuff(u, 'boost1'); // triggers 0-dt settle -> heal hook adds +74/s -> final rate 75/s
  assert.equal(fired, true);
  assert.equal(u._hpRegenRate, 75);
  assert.equal(u._hpRegenTimer.period, fpPeriodFromRate(75));

  // Case B: heal listener retreats & immediately redeploys unit during 0-dt settle -> new life keeps fresh timer.
  const b2 = makeRegBattle();
  const u2 = b2.allyUnits[0];
  u2.base.respawnTime = 0;
  u2.base.cost = 0;
  b2.addBuff(u2, { key: 'base1', mods: { hpRegen: 1 }, persist: true });
  u2.hp = u2.s.maxHp - 100;
  for (let i = 1; i <= 15; i++) b2.step();
  b2.addBuff(u2, { key: 'boost1', mods: { hpRegen: 1 } });

  let redeployed = false;
  b2.on('heal', ({ target }) => {
    if (!redeployed && target === u2) {
      redeployed = true;
      b2.retreat(u2, { reason: 'manual' });
      b2.redeploy(u2, { free: true });
    }
  });
  b2.removeBuff(u2, 'boost1');
  assert.equal(redeployed, true);
  assert.equal(u2._hpRegenTimer.remaining, Q32_ONE); // fresh deployment full period, not Q32_ONE + 2048
  checkInvariants(b);
  checkInvariants(b2);
});

test('same-rate aura refresh skips 0-dt settle, maxHp removal updates ratio timer, and multi-payout clamps at maxHp keeping residual', () => {
  const b = makeRegBattle();
  const u = b.allyUnits[0];
  b.addBuff(u, { key: 'base1', mods: { hpRegen: 1 } });
  const startHp = u.s.maxHp - 100;
  u.hp = startHp;
  for (let i = 1; i <= 15; i++) b.step();
  b.addBuff(u, { key: 'aura', mods: { hpRegen: 1 } }); // remaining = 2048 < EPSILON
  // Same-rate refresh must not trigger a 0-dt settle.
  b.addBuff(u, { key: 'aura', mods: { hpRegen: 1 } });
  assert.equal(u.hp, startHp);
  assert.equal(u._hpRegenTimer.remaining, 2048);

  // maxHp buff removal with hpRegenRatio settles due HP and lengthens period back.
  const b2 = makeRegBattle();
  const u2 = b2.allyUnits[0];
  b2.addBuff(u2, { key: 'ratio', mods: { hpRegenRatio: 0.001 } });
  const pLow = u2._hpRegenTimer.period;
  b2.addBuff(u2, { key: 'hpUp', mods: { hpPct: 1 } });
  const pHigh = u2._hpRegenTimer.period;
  assert.ok(pHigh < pLow);
  u2.hp = u2.s.maxHp - 100;
  u2._hpRegenTimer.remaining = Q32_EPSILON - 1;
  b2.removeBuff(u2, 'hpUp');
  assert.equal(u2._hpRegenTimer.period, pLow);
  assert.equal(u2._hpRegenTimer.remaining, pLow + Q32_EPSILON - 1);
  assert.ok(Math.abs(u2.hp - (u2.s.maxHp - 49)) < 1e-9);

  // Multi-payout clamping at maxHp preserves timer residual.
  const b3 = makeRegBattle();
  const u3 = b3.allyUnits[0];
  b3.addBuff(u3, { key: 'r75', mods: { hpRegen: 75 } });
  u3.hp = u3.s.maxHp - 1;
  b3.step(); // +2 payout clamped to +1, remaining preserved at 28633253
  assert.equal(u3.hp, u3.s.maxHp);
  assert.equal(u3._hpRegenTimer.remaining, 28633253);

  // hpFinal (final addition to maxHp) feeds hpRegenRatio in readHpRegenRate without resolving lazy maxHp.
  const b4 = makeRegBattle();
  const u4 = b4.allyUnits[0];
  b4.addBuff(u4, { key: 'ratio', mods: { hpRegenRatio: 0.05 } });
  const rateBefore = u4.readHpRegenRate();
  b4.addBuff(u4, { key: 'hpFinal', mods: { hpFinal: 1000 } });
  assert.ok(Math.abs(u4.readHpRegenRate() - (rateBefore + 50)) < 1e-9);
  assert.equal(u4._hpRegenTimer.period, fpPeriodFromRate(u4.readHpRegenRate()));
  checkInvariants(b);
  checkInvariants(b2);
  checkInvariants(b3);
  checkInvariants(b4);
});

test('non-regulation battles keep continuous fractional HP regeneration', () => {
  for (const overrides of [
    { round: 14 },
    { kind: 'unite' },
    { kind: 'boss', stageId: 'act3autochess_b01' },
    { modeId: 'mode_multi_normal' },
    { version: 'act2autochess@V2_1', stageId: 'act2autochess_m04' },
  ]) {
    const b = makeRegBattle(overrides);
    const u = b.allyUnits[0];
    b.addBuff(u, { key: 'regen75', mods: { hpRegen: 75 } });
    const startHp = u.s.maxHp - 500;
    u.hp = startHp;
    b.step();
    assert.ok(Math.abs((u.hp - startHp) - 2.5) < 1e-9, JSON.stringify(overrides));
    b.step();
    assert.ok(Math.abs((u.hp - startHp) - 5.0) < 1e-9, JSON.stringify(overrides));
  }
});
