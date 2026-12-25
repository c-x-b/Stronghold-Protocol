import { after, test } from 'node:test';
import assert from 'node:assert/strict';

import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { Battle } from '../../server/sim/Battle.js';
import { installContent } from '../../server/sim/content/index.js';
import {
  PrecisePeriodicTimer,
  Q32_EPSILON,
  Q32_ONE,
  Q32_STEP,
  fpDiv,
  fpFromFloat,
} from '../../server/sim/periodicTimer.js';
import { checkInvariants } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function makeRegBattle(overrides = {}) {
  const raw = getVersionData(overrides.version ?? 'act3autochess@V3_1_1');
  setGameData(raw);
  const b = new Battle({
    kind: overrides.kind ?? 'normal',
    modeId: overrides.modeId ?? 'mode_multi_abyss',
    round: overrides.round ?? 4,
    data: new DataSource(raw),
    stageId: overrides.stageId ?? 'act3autochess_m04',
    autoFinish: false,
    timeLimit: 300,
    seed: 1,
    flags: { dpInit: 10, dpPerSec: 1, dpMax: 99, ...(overrides.flags || {}) },
    players: overrides.players ?? [{ playerId: 'p1', seat: 1, units: [] }],
  });
  installContent(b);
  b.start();
  return b;
}

test('natural DP pays integers via Q32 PrecisePeriodicTimer at updates 30, 300 and 331', () => {
  const b = makeRegBattle();
  const ps = b.getPlayer('p1');
  assert.equal(ps.dp, 10);

  for (let u = 1; u <= 29; u++) {
    b.step();
    assert.equal(ps.dp, 10, `update ${u} must still hold integer 10`);
  }
  b.step(); // update 30 (tick 29)
  assert.equal(ps.dp, 11);

  for (let u = 31; u <= 299; u++) b.step();
  assert.equal(ps.dp, 19);
  b.step(); // update 300 (tick 299)
  assert.equal(ps.dp, 20);

  for (let u = 301; u <= 329; u++) b.step();
  assert.equal(ps.dp, 20);
  b.step(); // update 330 (tick 329): residual 45056 >= 42950
  assert.equal(ps.dp, 20);
  b.step(); // update 331 (tick 330): 11th payout
  assert.equal(ps.dp, 21);

  checkInvariants(b);
});

test('reaching dpMax via natural gain or addDp resets timer to a full period with no post-resume drift', () => {
  const b = makeRegBattle({ flags: { dpInit: 98, dpPerSec: 1, dpMax: 99 } });
  const ps = b.getPlayer('p1');

  for (let u = 1; u <= 30; u++) b.step();
  assert.equal(ps.dp, 99);
  // SetCost resets remaining to period (wiping the 4096 residual).
  assert.equal(ps.dpTimer.remaining, Q32_ONE);

  // Staying at cap keeps remaining at full period.
  for (let u = 1; u <= 15; u++) b.step();
  assert.equal(ps.dp, 99);
  assert.equal(ps.dpTimer.remaining, Q32_ONE);

  // Spend 20 DP: 10th gain after resume must land on update 300 (40960 < 42950), not 301.
  b.addDp('p1', -20);
  assert.equal(ps.dp, 79);
  for (let u = 1; u <= 299; u++) b.step();
  assert.equal(ps.dp, 88);
  b.step(); // update 300 after resume
  assert.equal(ps.dp, 89);

  // Mid-period external addDp hitting dpMax wipes partial elapsed progress.
  for (let u = 1; u <= 15; u++) b.step();
  assert.ok(ps.dpTimer.remaining < Q32_ONE);
  b.addDp('p1', 10);
  assert.equal(ps.dp, 99);
  assert.equal(ps.dpTimer.remaining, Q32_ONE);

  // After spending again, next gain takes a full 30 updates (not 15).
  b.addDp('p1', -5);
  for (let u = 1; u <= 29; u++) {
    b.step();
    assert.equal(ps.dp, 94);
  }
  b.step();
  assert.equal(ps.dp, 95);
  checkInvariants(b);
});

test('multi-payout hitting dpMax clamps DP and resets timer to full period', () => {
  const b = makeRegBattle({ flags: { dpInit: 98, dpPerSec: 75, dpMax: 99 } });
  const ps = b.getPlayer('p1');
  b.step();
  assert.equal(ps.dp, 99);
  assert.equal(ps.dpTimer.remaining, ps.dpTimer.period);
  checkInvariants(b);
});

test('dynamic dpPerSec changes preserve fractional progress and handle zero-rate pause/resume', () => {
  const b = makeRegBattle({ flags: { dpInit: 10, dpPerSec: 1, dpMax: 99 } });
  const ps = b.getPlayer('p1');

  // 15 updates at 1/s -> half a period elapsed.
  for (let u = 1; u <= 15; u++) b.step();
  assert.equal(ps.dp, 10);

  // Double rate to 2/s (period 0.5 s): remaining becomes ~0.25 s (~8 updates).
  b.flags.dpPerSec = 2;
  for (let u = 1; u <= 7; u++) {
    b.step();
    assert.equal(ps.dp, 10);
  }
  b.step(); // 8th update at 2/s crosses half of 0.5 s
  assert.equal(ps.dp, 11);

  // Drop to 0/s -> invalidates timer and stops DP gain.
  b.flags.dpPerSec = 0;
  for (let u = 1; u <= 30; u++) b.step();
  assert.equal(ps.dp, 11);
  assert.equal(ps.dpTimer.valid, false);

  // Resume at 1/s -> restarts from a full period (30 updates).
  b.flags.dpPerSec = 1;
  for (let u = 1; u <= 29; u++) {
    b.step();
    assert.equal(ps.dp, 11);
  }
  b.step();
  assert.equal(ps.dp, 12);
  checkInvariants(b);
});

test('PrecisePeriodicTimer validity threshold, readiness boundary and Q32 division rounding', () => {
  // get_isValid requires strictly > EPSILON (42950).
  assert.equal(new PrecisePeriodicTimer(0).valid, false);
  assert.equal(new PrecisePeriodicTimer(-1).valid, false);
  assert.equal(new PrecisePeriodicTimer(NaN).valid, false);
  assert.equal(new PrecisePeriodicTimer(Infinity).valid, false);
  assert.equal(new PrecisePeriodicTimer(Q32_EPSILON).valid, false);
  assert.equal(new PrecisePeriodicTimer(Q32_EPSILON + 1).valid, true);

  // Readiness threshold: remaining < 42950 after step deduction.
  for (const [remAfter, wantCount, wantRem] of [
    [Q32_EPSILON - 1, 1, Q32_ONE + Q32_EPSILON - 1],
    [Q32_EPSILON, 0, Q32_EPSILON],
    [Q32_EPSILON + 1, 0, Q32_EPSILON + 1],
  ]) {
    const t = new PrecisePeriodicTimer(Q32_ONE);
    t.remaining = Q32_STEP + remAfter;
    assert.equal(t.advance(), wantCount, `remAfter=${remAfter}`);
    assert.equal(t.remaining, wantRem, `remAfter=${remAfter} remaining`);
  }

  // Multi-payout boundary when 1st payout lands on EPSILON - 1 vs EPSILON.
  const p = 100000;
  const hit2 = new PrecisePeriodicTimer(p);
  hit2.remaining = Q32_STEP - p + (Q32_EPSILON - 1);
  assert.equal(hit2.advance(), 2);
  assert.equal(hit2.remaining, p + Q32_EPSILON - 1);

  const hit1 = new PrecisePeriodicTimer(p);
  hit1.remaining = Q32_STEP - p + Q32_EPSILON;
  assert.equal(hit1.advance(), 1);
  assert.equal(hit1.remaining, Q32_EPSILON);

  // FP.op_Division rounds half-up: FP(1) / FP(75) = 57266231.
  assert.equal(fpDiv(Q32_ONE, 75 * Q32_ONE), 57266231);
  assert.equal(fpFromFloat(1 / Math.fround(1)), Q32_ONE);
  assert.equal(fpFromFloat(0), 0);
  assert.equal(fpFromFloat(-1), 0);
  assert.equal(fpFromFloat(NaN), 0);
  assert.equal(fpFromFloat(Infinity), 0);
});

test('multi-player DP timers advance independently and gate redeploy at exact integer payout ticks', () => {
  const b = makeRegBattle({
    flags: { dpInit: 10, dpPerSec: 1, dpMax: 99 },
    players: [
      { playerId: 'p1', seat: 1, units: [{ chessId: 'chess_char_1_01_a', row: 9, col: 4 }] },
      { playerId: 'p2', seat: 2, units: [] },
    ],
  });
  const p1 = b.getPlayer('p1');
  const p2 = b.getPlayer('p2');
  const u = p1.units[0];
  u.base.respawnTime = 0;
  u.base.cost = 11;
  // Cap p2 while p1 accumulates, proving per-player independence.
  p2.dp = 99;
  b.retreat(u, { reason: 'manual' });
  u.respawnAt = 0;

  for (let step = 1; step <= 29; step++) {
    b.step();
    assert.equal(u.alive, false, `update ${step} still has 10 DP (< 11 cost)`);
    assert.equal(p2.dp, 99);
    assert.equal(p2.dpTimer.remaining, Q32_ONE);
  }
  b.step(); // update 30 (t29) grants 11th DP; ordinary redeploy waits for the next t21+6n scan at t33
  assert.equal(p1.dp, 11);
  assert.equal(u.alive, false);
  for (let step = 31; step <= 33; step++) {
    b.step();
    assert.equal(u.alive, false);
  }
  b.step(); // t33 scan deploys using the 11 DP
  assert.equal(u.alive, true);
  assert.equal(p1.dp, 0);
  checkInvariants(b);
});

test('non-regulation battles keep continuous fractional DP accumulation', () => {
  for (const overrides of [
    { round: 14 },
    { kind: 'unite' },
    { kind: 'boss', stageId: 'act3autochess_b01' },
    { modeId: 'mode_multi_normal' },
    { version: 'act2autochess@V2_1', stageId: 'act2autochess_m04' },
  ]) {
    const b = makeRegBattle(overrides);
    const ps = b.getPlayer('p1');
    b.step();
    assert.ok(Math.abs(ps.dp - (10 + 1 / 30)) < 1e-12, JSON.stringify(overrides));
    for (let u = 2; u <= 330; u++) b.step();
    assert.ok(Math.abs(ps.dp - 21) < 1e-9, JSON.stringify(overrides));
  }
});
