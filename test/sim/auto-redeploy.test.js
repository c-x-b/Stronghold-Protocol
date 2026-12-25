import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS, DOWN_STATE } from '../../server/sim/constants.js';
import { DataSource, getDefaultSource } from '../../server/sim/simdata.js';
import { chessRec, makeBattle, checkInvariants } from '../helpers/battleHarness.js';

function makeField(ops, { version = 'act3autochess@V3_1_1', modeId = 'mode_multi_abyss', round = 6, kind, split = false, dpInit = 50, dpPerSec = 0, dpMax = 99 } = {}) {
  const chess = {};
  const units = ops.map((op, i) => {
    const id = `rd_${i}`;
    chess[id] = chessRec({
      id,
      stats: {
        maxHp: 1000, atk: 100, def: 0, res: 0, blockCnt: 1,
        cost: op.cost ?? 6, respawnTime: op.respawnTime ?? 16,
      },
      skill: null,
    });
    return { chessId: id, kind: 'chess', uid: i + 1, row: op.row ?? 10, col: op.col ?? (3 + i) };
  });
  const players = split ? units.map((u, seat) => ({
    playerId: `p${seat}`, seat, side: 'L', colOffset: 0, units: [u], bonds: {}, playerEffects: [],
  })) : undefined;
  const data = new DataSource({ config: { version: { id: version } }, chess }, getDefaultSource());
  const h = makeBattle({
    modeId,
    round,
    ...(kind ? { kind } : {}),
    data,
    units,
    players,
    content: 'none',
    autoFinish: false,
    timeLimit: 200,
    flags: { dpInit, dpPerSec, dpMax },
  });
  h.b.start();
  return { ...h, op: (i) => h.unit(`rd_${i}`) };
}

test('Q32 card respawn timer matches exact readiness ticks (16s -> 481st, 10s -> 300th, 11s -> 331st) and t21+6n scans', () => {
  // 16s recycled after Deck on t21 (during t21 object/tick phase):
  // t501 = 480th Deck update (rem=65536 >= 42950 -> still COUNTING),
  // t502 = 481st Deck update (READY), first ordinary scan is t507.
  {
    const h = makeField([{ respawnTime: 16, cost: 6 }]);
    const u = h.op(0);
    const deploys = [];
    h.b.on('deploy', ({ unit }) => { if (unit === u) deploys.push(h.b.tickCount); });
    h.b.on('tick', () => { if (h.b.tickCount === 21) h.b.kill(u); });
    h.step(501); // ticks 0..500
    assert.equal(u.alive, false);
    h.step(); // tick 501 (480th Deck tick)
    assert.equal(u.alive, false);
    assert.equal(h.b._isRespawnCardReady(u), false);
    assert.equal(h.b._downState(u), DOWN_STATE.COUNTING);
    h.step(); // tick 502 (481st Deck tick -> READY, but not a t21+6n scan)
    assert.equal(u.alive, false);
    assert.equal(h.b._isRespawnCardReady(u), true);
    h.step(4); // ticks 503..506 (not scan ticks)
    assert.equal(u.alive, false);
    h.step(); // tick 507 (scan tick -> deploys!)
    assert.equal(u.alive, true);
    assert.deepEqual(deploys, [507]);
    checkInvariants(h.b);
  }

  // Recycled after Deck on t20 -> 481st Deck tick is t501 (itself a scan tick) -> deploys on t501.
  // Recycled BEFORE Deck on t21 -> 1st Deck tick is t21, 481st is t501 -> deploys on t501.
  // Recycled after Deck on t22 -> 481st Deck tick is t503 -> deploys on t507.
  for (const [killMode, expectedTick] of [['t20-after', 501], ['t21-before', 501], ['t22-after', 507]]) {
    const h = makeField([{ respawnTime: 16, cost: 6 }]);
    const u = h.op(0);
    const deploys = [];
    h.b.on('deploy', ({ unit }) => { if (unit === u) deploys.push(h.b.tickCount); });
    if (killMode === 't20-after') h.b.on('tick', () => { if (h.b.tickCount === 20) h.b.kill(u); });
    else if (killMode === 't22-after') h.b.on('tick', () => { if (h.b.tickCount === 22) h.b.kill(u); });
    else {
      h.step(21); // now tickCount === 21, BEFORE t21 Deck phase
      h.b.kill(u);
    }
    while (h.b.tickCount <= expectedTick) h.step();
    assert.deepEqual(deploys, [expectedTick], `killMode=${killMode}`);
    checkInvariants(h.b);
  }

  // 10s (300th Deck tick leaves 40960 < 42950 -> READY on t321 & deploys on t321)
  // vs 11s (330th Deck tick leaves 45056 >= 42950 -> READY on t352 & deploys on t357)
  for (const [sec, readyTick, deployTick] of [[10, 321, 321], [11, 352, 357]]) {
    const h = makeField([{ respawnTime: sec, cost: 6 }]);
    const u = h.op(0);
    const deploys = [];
    h.b.on('deploy', ({ unit }) => { if (unit === u) deploys.push(h.b.tickCount); });
    h.b.on('tick', () => { if (h.b.tickCount === 21) h.b.kill(u); });
    while (h.b.tickCount < readyTick) h.step();
    assert.equal(h.b._isRespawnCardReady(u), false, `${sec}s not ready before t${readyTick}`);
    h.step(); // tick === readyTick
    assert.equal(h.b._isRespawnCardReady(u) || u.alive, true, `${sec}s ready at t${readyTick}`);
    while (h.b.tickCount <= deployTick) h.step();
    assert.deepEqual(deploys, [deployTick], `${sec}s deployed at t${deployTick}`);
    checkInvariants(h.b);
  }
});

test('auto-redeploy enforces integer DP floor, FloorToInt scaled cost, and waits for next scan after DP arrival', () => {
  // Cost 6, natural 1 DP/s from t0, net 5 DP before t507 -> t507 blocked (WAIT_DP);
  // 17th DP arrives on t510 (511th DP update, dp -> 6) -> next scan t513 deploys.
  {
    const h = makeField([{ respawnTime: 16, cost: 6 }], { dpInit: 0, dpPerSec: 1, dpMax: 99 });
    const u = h.op(0), ps = h.b.players[0];
    const deploys = [];
    h.b.on('deploy', ({ unit }) => { if (unit === u) deploys.push(h.b.tickCount); });
    h.b.on('tick', () => { if (h.b.tickCount === 21) h.b.kill(u); });
    h.step(502); // ticks 0..501
    // Set dp = 5 right after t501; the 17th natural DP payout lands on t510 (511th DP update).
    ps.dp = 5;
    h.step(6); // ticks 502..507
    assert.equal(u.alive, false);
    assert.equal(h.b._downState(u), DOWN_STATE.WAIT_DP);
    h.step(5); // ticks 508..512 (DP arrives on t510 -> 6, still not a scan tick)
    assert.equal(ps.dp, 6);
    assert.equal(u.alive, false);
    h.step(); // tick 513 (scan tick -> deploys!)
    assert.equal(u.alive, true);
    assert.equal(ps.dp, 0);
    assert.deepEqual(deploys, [513]);
    checkInvariants(h.b);
  }

  // Fractional DP 5.9 cannot pay integer cost 6; scaled cost uses FloorToInt (10 * 0.7 -> 6)
  {
    const h = makeField([{ respawnTime: 0, cost: 10 }], { dpInit: 0, dpPerSec: 0 });
    const u = h.op(0), ps = h.b.players[0];
    h.b.addBuff(u, { key: 'test:discount', mods: { costMul: 0.7 }, persist: true, allowDead: true });
    h.b.kill(u);
    ps.dp = 5.9;
    h.step(22); // ticks 0..21: card ready on t0 Deck, scanned at t21, floor(5.9) = 5 < 6 -> waits
    assert.equal(u.alive, false);
    ps.dp = 6;
    h.step(6); // ticks 22..27 -> floor(6) >= floor(10 * 0.7 = 6) -> deploys at t27!
    assert.equal(u.alive, true);
    assert.equal(ps.dp, 0);
    checkInvariants(h.b);
  }
});

test('auto-redeploy scans in original chess order, caps at 1 success per player, skips failures, and keeps players independent', () => {
  // Op A at col 3 (higher priority in chess order) and Op B at col 5.
  // Staggered deaths in separate scan windows: B dies t10 (ready t491 -> t495), A dies t15 (ready t496 -> t501).
  {
    const h = makeField([{ col: 3, respawnTime: 16, cost: 6 }, { col: 5, respawnTime: 16, cost: 6 }]);
    const A = h.op(0), B = h.op(1);
    const order = [];
    h.b.on('deploy', ({ unit }) => order.push([h.b.tickCount, unit.uid]));
    h.b.on('tick', () => {
      if (h.b.tickCount === 10) h.b.kill(B);
      if (h.b.tickCount === 15) h.b.kill(A);
    });
    h.step(514); // ticks 0..513
    assert.deepEqual(order, [[495, 2], [501, 1]]);
    checkInvariants(h.b);
  }
  // Staggered deaths inside the SAME scan window: B dies t18 (ready t499), A dies t20 (ready t501);
  // both are READY on t501 scan -> original chess order deploys A on t501, B waits until t507.
  {
    const h = makeField([{ col: 3, respawnTime: 16, cost: 6 }, { col: 5, respawnTime: 16, cost: 6 }]);
    const A = h.op(0), B = h.op(1);
    const order = [];
    h.b.on('deploy', ({ unit }) => order.push([h.b.tickCount, unit.uid]));
    h.b.on('tick', () => {
      if (h.b.tickCount === 18) h.b.kill(B);
      if (h.b.tickCount === 20) h.b.kill(A);
    });
    h.step(508);
    assert.deepEqual(order, [[501, 1], [507, 2]]);
    checkInvariants(h.b);
  }
  // Both die at t21 (B killed first, A second), both ready at t502 -> chess order A deploys t507, B waits t513
  {
    const h = makeField([{ col: 3, respawnTime: 16, cost: 6 }, { col: 5, respawnTime: 16, cost: 6 }]);
    const A = h.op(0), B = h.op(1);
    const order = [];
    h.b.on('deploy', ({ unit }) => order.push([h.b.tickCount, unit.uid]));
    h.b.on('tick', () => {
      if (h.b.tickCount === 21) { h.b.kill(B); h.b.kill(A); }
    });
    h.step(514);
    assert.deepEqual(order, [[507, 1], [513, 2]]);
    checkInvariants(h.b);
  }

  // First candidate fails (not enough DP for cost 20), second candidate (cost 6) still deploys on t507
  {
    const h = makeField([{ col: 3, respawnTime: 16, cost: 20 }, { col: 5, respawnTime: 16, cost: 6 }], { dpInit: 10 });
    const A = h.op(0), B = h.op(1);
    const order = [];
    h.b.on('deploy', ({ unit }) => order.push([h.b.tickCount, unit.uid]));
    h.b.on('tick', () => { if (h.b.tickCount === 21) { h.b.kill(A); h.b.kill(B); } });
    h.step(508);
    assert.deepEqual(order, [[507, 2]]);
    assert.equal(A.alive, false);
    assert.equal(B.alive, true);
    checkInvariants(h.b);
  }

  // Two players are independent: both deploy 1 operator on t507
  {
    const h = makeField([{ col: 3, respawnTime: 16, cost: 6 }, { col: 5, respawnTime: 16, cost: 6 }], { split: true });
    const A = h.op(0), B = h.op(1);
    const order = [];
    h.b.on('deploy', ({ unit }) => order.push([h.b.tickCount, unit.uid]));
    h.b.on('tick', () => { if (h.b.tickCount === 21) { h.b.kill(A); h.b.kill(B); } });
    h.step(508);
    assert.deepEqual(order, [[507, 1], [507, 2]]);
    checkInvariants(h.b);
  }
});

test('auto-redeploy runs SpawnPrefab (_deploy) before deducting DP, preserves free-deploy flags, and syncs external respawnAt cuts', () => {
  // Deploy hook must see pre-payment DP (20), while DP after the step is 14
  {
    const h = makeField([{ respawnTime: 16, cost: 6 }], { dpInit: 20 });
    const u = h.op(0), ps = h.b.players[0];
    let dpDuringDeploy = null;
    h.b.on('deploy', ({ unit }) => { if (unit === u) dpDuringDeploy = ps.dp; });
    h.b.on('tick', () => { if (h.b.tickCount === 21) h.b.kill(u); });
    h.step(508);
    assert.equal(u.alive, true);
    assert.equal(dpDuringDeploy, 20);
    assert.equal(ps.dp, 14);
    checkInvariants(h.b);
  }

  // Free-deploy flag cleared inside deploy hook still pays 0 DP; external respawnAt = battle.time turns ready next Deck tick
  {
    const h = makeField([{ respawnTime: 16, cost: 12 }], { dpInit: 20 });
    const u = h.op(0), ps = h.b.players[0];
    h.b.on('death', ({ unit }) => {
      if (unit === u) {
        u.mem.indomFreeDeploy = true;
        u.respawnAt = h.b.time;
      }
    });
    h.b.on('deploy', ({ unit }) => { if (unit === u) u.mem.indomFreeDeploy = false; });
    h.b.on('tick', () => { if (h.b.tickCount === 21) h.b.kill(u); });
    h.step(27); // ticks 0..26 (ready on t22 Deck, not scanned yet)
    assert.equal(u.alive, false);
    assert.equal(h.b._isRespawnCardReady(u), true);
    h.step(); // tick 27 -> deploys free!
    assert.equal(u.alive, true);
    assert.equal(ps.dp, 20);
    checkInvariants(h.b);
  }

  // No early auto-redeploy on t3, t9, or t15 even when ready at t0; first scan is t21
  {
    const h = makeField([{ respawnTime: 0, cost: 6 }], { dpInit: 50 });
    const u = h.op(0);
    h.b.kill(u);
    h.step(21); // ticks 0..20 (ready after t0 Deck, still no scan at t3/t9/t15)
    assert.equal(h.b._isRespawnCardReady(u), true);
    assert.equal(u.alive, false);
    h.step(); // tick 21 -> first ordinary scan deploys
    assert.equal(u.alive, true);
    checkInvariants(h.b);
  }

  // First candidate fails (occupied rest tile) -> skips to next candidate; explicit redeploy does not consume scan quota
  {
    const h = makeField([
      { col: 3, respawnTime: 16, cost: 6 },
      { col: 5, respawnTime: 16, cost: 6 },
      { col: 7, respawnTime: 16, cost: 6 },
    ], { dpInit: 50 });
    const A = h.op(0), B = h.op(1), C = h.op(2);
    const order = [];
    h.b.on('deploy', ({ unit }) => order.push([h.b.tickCount, unit.uid]));
    h.b.on('tick', () => {
      if (h.b.tickCount === 21) {
        h.b.kill(A);
        h.b.kill(B);
        h.b.kill(C);
        // Occupy A's rest tile with a live unit so A's check fails on t507
        h.b._occ[A.homeR * COLS + A.homeC] = { alive: true };
      }
      // On t506 (just before t507), explicitly redeploy C free; B should still claim t507's ordinary scan
      if (h.b.tickCount === 506) h.b.redeploy(C, { free: true });
    });
    h.step(508);
    assert.deepEqual(order, [[506, 3], [507, 2]]);
    assert.equal(A.alive, false);
    assert.equal(B.alive, true);
    assert.equal(C.alive, true);
    h.b._occ[A.homeR * COLS + A.homeC] = null;
    checkInvariants(h.b);
  }

  // Already-READY card stays READY if external content clamps respawnAt to battle.time right before a scan tick
  {
    const h = makeField([{ respawnTime: 16, cost: 6 }], { dpInit: 50 });
    const u = h.op(0);
    const deploys = [];
    h.b.on('deploy', ({ unit }) => { if (unit === u) deploys.push(h.b.tickCount); });
    h.b.on('tick', () => {
      if (h.b.tickCount === 21) h.b.kill(u);
      if (h.b.tickCount === 505) u.respawnAt = Math.max(h.b.time, u.respawnAt - 5);
    });
    h.step(508);
    assert.deepEqual(deploys, [507]);
    checkInvariants(h.b);
  }

  // External respawnAt = Infinity locks out auto-redeploy even after READY
  {
    const h = makeField([{ respawnTime: 1, cost: 6 }], { dpInit: 20 });
    const u = h.op(0);
    h.b.kill(u);
    h.step(35);
    assert.equal(u.alive, true);
    h.b.kill(u);
    u.respawnAt = Infinity;
    h.step(60);
    assert.equal(u.alive, false);
    checkInvariants(h.b);
  }

  // Mid-battle dynamically spawned operators (bench switch via spawnOperator / _createAllyFromInput) join chess order
  // and auto-redeploy after dying without forcing manualChecks on late entrants
  {
    const h = makeField([{ col: 3, respawnTime: 16, cost: 6 }], { dpInit: 50 });
    const ps = h.b.players[0];
    const spawned = h.b.spawnOperator(ps.playerId, 'rd_0', 10, 6);
    assert.ok(spawned);
    assert.equal(!!spawned.manualChecks, false);
    const deploys = [];
    h.b.on('deploy', ({ unit }) => { if (unit === spawned) deploys.push(h.b.tickCount); });
    h.b.on('tick', () => { if (h.b.tickCount === 21) h.b.kill(spawned); });
    h.step(508);
    assert.equal(spawned.alive, true);
    assert.deepEqual(deploys, [507]);
    checkInvariants(h.b);
  }

  // Post-Deck external respawnAt mutation on a non-scan tick never double-subtracts 1 tick, never depends on
  // whether an earlier candidate deployed on a scan tick, and snapshot()/_downState() are strictly side-effect-free
  for (const withSnapshot of [false, true]) {
    // 10s set during t22 tick hook -> 300th Deck tick is t322 -> deploys on t327 (not t321)
    const h = makeField([{ respawnTime: 16, cost: 6 }], { dpInit: 50 });
    const u = h.op(0);
    const deploys = [];
    h.b.on('deploy', ({ unit }) => { if (unit === u) deploys.push(h.b.tickCount); });
    h.b.on('tick', () => {
      if (h.b.tickCount === 22) {
        h.b.retreat(u, { reason: 'manual' });
        u.respawnAt = h.b.time + 10;
        if (withSnapshot) {
          const prevSynced = u._respawnSyncedAt;
          h.b.snapshot();
          assert.equal(u._respawnSyncedAt, prevSynced, 'snapshot must not mutate _respawnSyncedAt');
        }
      }
    });
    h.step(328);
    assert.deepEqual(deploys, [327], `withSnapshot=${withSnapshot}`);
    checkInvariants(h.b);
  }
  {
    // Sub-tick cut (+0.05s = 1.5 ticks) on non-scan tick t500 -> needs 2 Deck ticks (t501, t502) -> deploys on t507
    const h = makeField([{ respawnTime: 16, cost: 6 }], { dpInit: 50 });
    const u = h.op(0);
    const deploys = [];
    h.b.on('deploy', ({ unit }) => { if (unit === u) deploys.push(h.b.tickCount); });
    h.b.on('tick', () => {
      if (h.b.tickCount === 21) h.b.kill(u);
      if (h.b.tickCount === 500) u.respawnAt = h.b.time + 0.05;
    });
    h.step(508);
    assert.deepEqual(deploys, [507]);
    checkInvariants(h.b);
  }
  {
    // Scan-tick order independence: B retreats and mutates respawnAt = time + 16 BEFORE auto-redeploy on t21,
    // yielding identical t507 deployment regardless of whether earlier candidate A deploys or fails on t21
    for (const aCanDeploy of [false, true]) {
      const h = makeField([
        { col: 3, respawnTime: 0, cost: aCanDeploy ? 6 : 99 },
        { col: 5, respawnTime: 16, cost: 6 },
      ], { dpInit: 50 });
      const A = h.op(0), B = h.op(1);
      h.b.kill(A); // ready on t0 Deck, eligible on t21 if aCanDeploy
      const bDeploys = [];
      h.b.on('deploy', ({ unit }) => { if (unit === B) bDeploys.push(h.b.tickCount); });
      h.b.addBuff(B, {
        key: 'test:retreat-on-t21',
        duration: 21 / 30,
        onExpire: () => {
          h.b.retreat(B, { reason: 'manual' });
          B.respawnAt = h.b.time + 16;
        },
      });
      h.step(508);
      assert.deepEqual(bDeploys, [507], `aCanDeploy=${aCanDeploy}`);
      checkInvariants(h.b);
    }
  }
  {
    // Sub-epsilon ratio cut on an already-READY card preserves READY without delaying deploy by 6 ticks
    const h = makeField([{ respawnTime: 10.0000004, cost: 6 }], { dpInit: 50 });
    const u = h.op(0);
    const deploys = [];
    h.b.on('deploy', ({ unit }) => { if (unit === u) deploys.push(h.b.tickCount); });
    h.b.on('tick', () => {
      if (h.b.tickCount === 21) h.b.kill(u);
    });
    h.step(321); // ticks 0..320
    let cutApplied = false;
    const origAutoDeploy = h.b._autoDeployPlayer.bind(h.b);
    h.b._autoDeployPlayer = (list) => {
      if (h.b.tickCount === 321 && !cutApplied) {
        assert.equal(h.b._isRespawnCardReady(u, true), true);
        const rem = Math.max(0, u.respawnAt - h.b.time);
        u.respawnAt = h.b.time + rem * 0.7;
        cutApplied = true;
      }
      return origAutoDeploy(list);
    };
    h.step(); // tick 321: must still deploy on t321 despite sub-epsilon ratio cut
    assert.equal(cutApplied, true);
    assert.deepEqual(deploys, [321]);
    checkInvariants(h.b);
  }
});

test('non-regulation battles preserve legacy per-tick multi-redeploy behavior', () => {
  for (const opts of [
    { version: 'act3autochess@V3_1' },
    { version: 'act2autochess@V2_1' },
    { version: 'act1autochess' },
    { modeId: 'mode_multi_normal' },
    { modeId: 'mode_single_normal' },
    { round: 14, kind: 'boss' },
    { round: 6, kind: 'unite' },
    { round: 6, kind: 'hidden' },
  ]) {
    const h = makeField([{ col: 3, respawnTime: 1, cost: 6 }, { col: 5, respawnTime: 1, cost: 6 }], opts);
    assert.equal(h.b._regulationRedeploy, false);
    const A = h.op(0), B = h.op(1);
    const deploys = [];
    h.b.on('deploy', ({ unit }) => deploys.push([h.b.tickCount, unit.uid]));
    h.b.kill(A);
    h.b.kill(B);
    h.step(32); // both redeploy together on tick 30 (NOT gated by t21+6n or 1-per-player)
    assert.deepEqual(deploys, [[30, 1], [30, 2]]);
    checkInvariants(h.b);
  }
});
