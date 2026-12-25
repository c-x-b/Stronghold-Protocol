import { after, test } from 'node:test';
import assert from 'node:assert/strict';

import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { Battle } from '../../server/sim/Battle.js';
import { installContent } from '../../server/sim/content/index.js';
import { FIXED_STEP } from '../../server/sim/constants.js';
import { Q32_ONE } from '../../server/sim/periodicTimer.js';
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

test('finite 1 s buff deducts FIXED_STEP per update, keeps 4096/2^32 after 30 updates and expires on update 31', () => {
  const b = makeRegBattle();
  const u = b.allyUnits[0];
  let expiredAt = null;
  const buff = b.addBuff(u, {
    key: 'blockPlus',
    duration: 1,
    mods: { blockCnt: 1 },
    onExpire: () => { expiredAt = b.tickCount + 1; },
  });

  for (let i = 1; i <= 29; i++) {
    b.step();
    assert.ok(u.findBuff('blockPlus'), `present at update ${i}`);
  }
  b.step(); // update 30: residual 4096 / 2^32 > 0
  assert.ok(u.findBuff('blockPlus'), 'must remain active after 30 updates');
  assert.equal(buff.timeLeft, 4096 / Q32_ONE);
  assert.equal(expiredAt, null);

  b.step(); // update 31: <= 0 expires
  assert.equal(u.findBuff('blockPlus'), null);
  assert.equal(expiredAt, 31);
  checkInvariants(b);
});

test('strict non-positive expiry distinguishes H (expires on step 1) from H + 1/2^32 (survives step 1)', () => {
  const b = makeRegBattle();
  const u = b.allyUnits[0];
  const exact = b.addBuff(u, { key: 'exactH', duration: FIXED_STEP, mods: { atkFlat: 10 } });
  const plusOne = b.addBuff(u, { key: 'plusOne', duration: FIXED_STEP + 1 / Q32_ONE, mods: { atkFlat: 20 } });

  b.step();
  assert.equal(u.findBuff('exactH'), null);
  assert.equal(exact.timeLeft, 0);
  assert.ok(u.findBuff('plusOne'), '1 Q32 unit residual must not be swallowed by tolerance');
  assert.equal(plusOne.timeLeft, 1 / Q32_ONE);

  b.step();
  assert.equal(u.findBuff('plusOne'), null);
  checkInvariants(b);
});

test('10 s and 30 s finite buffs expire on updates 301 and 901 with exact Q32 residuals', () => {
  const b = makeRegBattle();
  const u = b.allyUnits[0];
  const b10 = b.addBuff(u, { key: 'dur10', duration: 10, mods: { defFlat: 10 } });
  const b30 = b.addBuff(u, { key: 'dur30', duration: 30, mods: { defFlat: 20 } });

  for (let i = 1; i <= 300; i++) b.step();
  assert.ok(u.findBuff('dur10'));
  assert.equal(b10.timeLeft, 40960 / Q32_ONE);
  b.step(); // update 301
  assert.equal(u.findBuff('dur10'), null);

  for (let i = 302; i <= 900; i++) b.step();
  assert.ok(u.findBuff('dur30'));
  assert.equal(b30.timeLeft, 122880 / Q32_ONE);
  b.step(); // update 901
  assert.equal(u.findBuff('dur30'), null);
  checkInvariants(b);
});

test('enemy finite buffs, stack and extend refreshes use FIXED_STEP and strict <= 0', () => {
  const b = makeRegBattle({ units: [] });
  const e = b.spawnEnemy('enemy_1046_agent', { pos: [9, 6] });

  // Enemy 1 s buff survives update 30 and expires on update 31.
  b.addBuff(e, { key: 'e1s', duration: 1, mods: { defFlat: -10 } });
  for (let i = 1; i <= 30; i++) b.step();
  assert.ok(e.findBuff('e1s'));
  b.step();
  assert.equal(e.findBuff('e1s'), null);

  // Stack refresh resets to incoming duration; extend keeps max(remaining, duration).
  const st = b.addBuff(e, { key: 'st', duration: FIXED_STEP + 1 / Q32_ONE, refresh: 'stack', maxStacks: 3 });
  const ex = b.addBuff(e, { key: 'ex', duration: 2 * FIXED_STEP + 1 / Q32_ONE, refresh: 'extend' });
  b.step();
  assert.equal(st.timeLeft, 1 / Q32_ONE);
  assert.equal(ex.timeLeft, FIXED_STEP + 1 / Q32_ONE);

  b.addBuff(e, { key: 'st', duration: FIXED_STEP, refresh: 'stack', maxStacks: 3 });
  assert.equal(st.stacks, 2);
  assert.equal(st.timeLeft, FIXED_STEP);

  // Shorter extend must keep the longer existing timeLeft (FIXED_STEP + 1/Q32_ONE).
  b.addBuff(e, { key: 'ex', duration: FIXED_STEP, refresh: 'extend' });
  assert.equal(ex.timeLeft, FIXED_STEP + 1 / Q32_ONE);

  b.step();
  assert.equal(e.findBuff('st'), null);
  assert.ok(e.findBuff('ex'));
  assert.equal(ex.timeLeft, 1 / Q32_ONE);

  b.step();
  assert.equal(e.findBuff('ex'), null);
  checkInvariants(b);
});

test('valued status tail handover matches solo Q32 expiry with no ghost resurrection or +1 tick drift', () => {
  // Repro 1: weak 10 s at t=0, strong 8 s at tick 60 -> strong expires update 301, weak must NOT resurrect.
  const b1 = makeRegBattle({ units: [] });
  const e1 = b1.spawnEnemy('enemy_1046_agent', { pos: [9, 6] });
  b1.applyStatus(e1, 'slow', { duration: 10, value: 0.3 });
  for (let i = 1; i <= 60; i++) b1.step();
  b1.applyStatus(e1, 'slow', { duration: 8, value: 0.6 });
  for (let i = 61; i <= 300; i++) b1.step();
  assert.equal(e1.findBuff('slow')?.data?.value, 0.6);
  b1.step(); // update 301: strong expires and weak (10 s) has also reached its end
  assert.equal(e1.findBuff('slow'), null);

  // Repro 2: strong 1 s + weak 2 s at t=0 -> strong hands off on update 31, weak expires on exact update 61 (same as solo 2 s).
  const b2 = makeRegBattle({ units: [] });
  const e2 = b2.spawnEnemy('enemy_1046_agent', { pos: [9, 6] });
  const solo = b2.spawnEnemy('enemy_1046_agent', { pos: [9, 7] });
  b2.applyStatus(e2, 'slow', { duration: 1, value: 0.6 });
  b2.applyStatus(e2, 'slow', { duration: 2, value: 0.3 });
  b2.applyStatus(solo, 'slow', { duration: 2, value: 0.3 });

  for (let i = 1; i <= 30; i++) b2.step();
  assert.equal(e2.findBuff('slow')?.data?.value, 0.6);
  b2.step(); // update 31: handover to weak 0.3
  assert.equal(e2.findBuff('slow')?.data?.value, 0.3);

  for (let i = 32; i <= 60; i++) b2.step();
  assert.equal(e2.findBuff('slow')?.data?.value, 0.3);
  assert.equal(solo.findBuff('slow')?.data?.value, 0.3);
  b2.step(); // update 61: both expire on the exact same update
  assert.equal(e2.findBuff('slow'), null);
  assert.equal(solo.findBuff('slow'), null);
  checkInvariants(b1);
  checkInvariants(b2);
});

test('periodic onTick interval buff keeps legacy interval cadence alongside FIXED_STEP lifetime', () => {
  const b = makeRegBattle();
  const u = b.allyUnits[0];
  let ticks = 0;
  b.addBuff(u, { key: 'dot', duration: 1, interval: 1, onTick: () => { ticks++; } });
  for (let i = 1; i <= 30; i++) b.step();
  assert.equal(ticks, 1);
  assert.ok(u.findBuff('dot'));
  b.step(); // update 31 expires without firing a second interval tick
  assert.equal(ticks, 1);
  assert.equal(u.findBuff('dot'), null);
  checkInvariants(b);
});

test('applyStatus cold->freeze pairing on update 30, resist halving, and heavy levitate halving follow FIXED_STEP', () => {
  const b = makeRegBattle({ units: [] });
  const e = b.spawnEnemy('enemy_1046_agent', { pos: [9, 6] });
  b.applyStatus(e, 'cold', { duration: 1 });
  for (let i = 1; i <= 30; i++) b.step();
  // Cold still present on update 30 (4096/2^32 left) -> second cold pairs into freeze.
  assert.ok(e.findBuff('cold'));
  b.applyStatus(e, 'cold', { duration: 1 });
  assert.equal(e.findBuff('cold'), null);
  assert.ok(e.findBuff('freeze'));

  // Resist 0.5 halves 1 s stun to 0.5 s (15 updates leaves 2048/2^32, expires on 16).
  const eRes = b.spawnEnemy('enemy_1046_agent', { pos: [9, 7] });
  b.applyStatus(eRes, 'resist', { duration: 10, value: 0.5 });
  b.applyStatus(eRes, 'stun', { duration: 1 });
  for (let i = 1; i <= 15; i++) b.step();
  assert.ok(eRes.findBuff('stun'));
  b.step(); // 16th update
  assert.equal(eRes.findBuff('stun'), null);

  // Heavy unit (massLevel > 3) halves 1 s levitate to 0.5 s (expires on 16th update).
  const eHeavy = b.spawnEnemy('enemy_1046_agent', { pos: [9, 8] });
  eHeavy.base.massLevel = 4;
  eHeavy.markDirty();
  b.applyStatus(eHeavy, 'levitate', { duration: 1 });
  for (let i = 1; i <= 15; i++) b.step();
  assert.ok(eHeavy.findBuff('levitate'));
  b.step(); // 16th update
  assert.equal(eHeavy.findBuff('levitate'), null);
  checkInvariants(b);
});

test('infinite, NaN, zero and negative finite durations behave consistently', () => {
  const b = makeRegBattle();
  const u = b.allyUnits[0];
  b.addBuff(u, { key: 'perm', duration: Infinity, mods: { atkFlat: 5 } });
  b.addBuff(u, { key: 'nanDur', duration: NaN, mods: { atkFlat: 5 } });
  b.addBuff(u, { key: 'zero', duration: 0, mods: { atkFlat: 5 } });
  b.addBuff(u, { key: 'neg', duration: -1, mods: { atkFlat: 5 } });
  b.step();
  assert.ok(u.findBuff('perm'));
  assert.ok(u.findBuff('nanDur'));
  assert.equal(u.findBuff('zero'), null);
  assert.equal(u.findBuff('neg'), null);
  checkInvariants(b);
});

test('non-regulation battles keep 1/30 dt deduction and 1e-9 expiry tolerance', () => {
  for (const overrides of [
    { round: 14 },
    { kind: 'unite' },
    { kind: 'boss', stageId: 'act3autochess_b01' },
    { modeId: 'mode_multi_normal' },
    { modeId: 'mode_single_abyss' },
    { version: 'act3autochess@V3_1' },
    { version: 'act2autochess@V2_1', stageId: 'act2autochess_m04' },
  ]) {
    const b = makeRegBattle(overrides);
    const u = b.allyUnits[0];
    b.addBuff(u, { key: 'oneSec', duration: 1, mods: { blockCnt: 1 } });
    for (let i = 1; i <= 29; i++) {
      b.step();
      assert.ok(u.findBuff('oneSec'), `update ${i} ${JSON.stringify(overrides)}`);
    }
    b.step(); // update 30 removes under legacy dt + 1e-9 tolerance
    assert.equal(u.findBuff('oneSec'), null, JSON.stringify(overrides));
  }
});
