import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { allyWindup } from '../../server/sim/ai.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

const data = getVersionData('act3autochess@V3_1_1');
const dt = 143165440 / 2 ** 32;
after(() => { setGameData(null); resetData(); });

function field({ gold = false, before = 0, spawn, piece, ...opts } = {}) {
  setGameData(data);
  const earlier = Array.from({ length: before }, (_, i) => ({
    uid: i + 2, chessId: 'chess_char_1_02_a', row: 9 + i % 4, col: 2 + Math.floor(i / 4),
  }));
  const h = makeBattle({
    modeId: 'mode_multi_abyss', round: 6, autoFinish: false, data: new DataSource(data), hooks: [],
    units: [{ uid: 1, chessId: gold ? 'chess_char_3_11_b' : 'chess_char_3_11_a', row: 10, col: 8, ...piece }, ...earlier],
    enemies: spawn == null ? [] : [{
      key: 'enemy_1046_agent', time: spawn / 30, pos: [10, 8], mods: { hpMul: 100, speedMul: 0 },
    }],
    ...opts,
  });
  h.b.start();
  const u = h.unit(1);
  return { ...h, u, sk: u.skill, finish() { h.invariants(); assert.equal(h.b.errorCount, 0); } };
}

test('Skadi S2 casts at Locate and counts actual updates from the following step', () => {
  for (const gold of [false, true]) for (const before of [0, 1]) {
    const log = [];
    const { b, u, sk, step, finish } = field({ gold, before, setup(b) {
      for (const event of ['deploy', 'skillStart', 'skillEnd']) b.on(event, ({ unit }) => {
        if (unit.uid === 1) log.push([event, b.tickCount, Math.round(unit.s.atk * 10)]);
      });
    } });
    const duration = gold ? 25 : 20, updates = before ? 74 : 79;
    const end = (gold ? 702 : 552) + 5 * before;
    const idle = gold ? 12122 : 10150, active = gold ? 24662 : 18900;
    assert.equal(sk.id, 'skchr_skadi_2');
    assert.equal(b.tickCount, 0);
    assert.equal(b.time, 0);
    assert.deepEqual(log, [['deploy', 0, idle], ['skillStart', 0, idle]]);
    assert.equal(Math.round(u.s.atk * 10), active);
    assert.equal(sk.activations, 1);
    assert.equal(sk.timeLeft, duration - (updates - 31) * dt);
    step(end);
    assert.equal(sk.timeLeft * 2 ** 32, duration * 4096);
    assert.equal(Math.round(u.s.atk * 10), active);
    step();
    assert.equal(sk.active, false);
    assert.equal(sk.timeLeft, 0);
    assert.deepEqual(log[2], ['skillEnd', end, idle]);
    step();
    assert.equal(log.length, 3);
    finish();
  }
});

test('later board deployments see the talent immediately and the skill only after Locate', () => {
  const seen = [];
  const later = Array.from({ length: 7 }, (_, i) => ({
    uid: i + 2, chessId: 'chess_char_1_02_a', row: 12 - i % 4, col: 9 + Math.floor(i / 4),
  }));
  const { finish } = field({
    units: [{ uid: 1, chessId: 'chess_char_3_11_a', row: 10, col: 8 }, ...later],
    setup(b) {
      b.on('deploy', ({ unit }) => {
        if (unit.uid < 7) return;
        const holder = b.allyUnits.find(u => u.uid === 1);
        seen.push([unit.uid, Math.round(holder.s.atk), holder.skill.timeLeft]);
      });
    },
  });
  // The sixth and seventh later deployments are 30 and 35 updates after Skadi.
  assert.deepEqual(seen, [[7, 1015, 0], [8, 1890, 20 - 4 * dt]]);
  finish();
});

test('Locate spans the DP boundary without restarting Born or searching on its last step', () => {
  for (const gold of [false, true]) {
    for (const [round, before, a] of [[1, 7, 29], [3, 8, 30], [5, 9, 31], [2, 7, 32], [1, 22, 0]]) {
      const starts = [];
      const { b, u, sk, step, finish } = field({ gold, round, before, spawn: 0, setup(b) {
        b.on('skillStart', ({ unit }) => { if (unit.uid === 1) starts.push(b.tickCount); });
      } });
      const duration = gold ? 25 : 20, locate = 30 - a;
      assert.equal(u._openingBlock.updates, a);
      assert.equal(sk.active, a >= 31);
      assert.equal(sk.timeLeft, a >= 31 ? duration - (a - 31) * dt : 0);
      if (locate >= 0) {
        step(locate);
        assert.deepEqual(starts, []);
        assert.equal(sk.active, false);
        assert.equal(u.swing, null);
        step();
        assert.equal(sk.active, true);
        assert.equal(sk.timeLeft, duration);
        assert.equal(u.swing, null);
      }
      assert.deepEqual(starts, [Math.max(0, locate)]);
      assert.equal(Math.round(u.s.atk * 10), gold ? 24662 : 18900);
      const first = b.tickCount;
      step();
      assert.equal(sk.timeLeft, duration - (first - locate) * dt);
      assert.equal(u.swing?.at, first + allyWindup(b, u));
      finish();
    }
  }
});

test('stun and freeze do not prevent Locate, and recovering takes a state update', () => {
  for (const key of ['stun', 'freeze']) for (const length of [1, 2, 3]) {
    const { b, u, sk, step, finish } = field({ round: 1, before: 7, spawn: 0 });
    assert.ok(b.applyStatus(u, key, { duration: length / 30, force: true }));
    step(2);
    assert.equal(sk.active, true);
    assert.equal(sk.timeLeft, 20);
    assert.equal(u.swing, null);
    const first = length === 1 ? 2 : length + 1;
    step(first - 2);
    assert.equal(u.swing, null);
    step();
    assert.equal(u.swing?.at, first + allyWindup(b, u));
    assert.equal(sk.timeLeft, 20 - (first - 1) * dt);
    finish();
  }
});

test('unloading the old Attack cancels an unissued strike but leaves completed damage and the block intact', () => {
  for (const gold of [false, true]) for (const delta of [-1, 0, 1]) {
    const end = gold ? 702 : 552, due = end + delta;
    const { b, u, step, finish } = field({ gold, spawn: due - 27 });
    const hits = [];
    b.on('damaged', ({ source }) => { if (source === u) hits.push(b.tickCount); });
    step(end - 1);
    assert.equal(u.swing?.at, due);
    const [enemy] = u.blocking;
    assert.ok(enemy);
    step(2);
    assert.equal(u.swing, null);
    assert.equal(enemy.blockedBy, u);
    assert.deepEqual(hits, delta < 0 ? [due] : []);
    step();
    const wind = allyWindup(b, u);
    assert.equal(u.swing?.at, end + 1 + wind);
    step(wind);
    assert.deepEqual(hits, delta < 0 ? [due, end + 1 + wind] : [end + 1 + wind]);
    finish();
  }
});

test('the expiry step cannot also start a default attack, and there is no forced target', () => {
  for (const spawn of [552, 553, 554, undefined]) {
    const { u, step, finish } = field({ spawn });
    step(553);
    assert.equal(u.swing, null);
    step();
    assert.equal(!!u.swing, spawn <= 553);
    step();
    assert.equal(!!u.swing, spawn != null);
    finish();
  }
});

test('control before expiry cancels the old swing, independently of a nonlethal release', () => {
  for (const key of ['stun', 'freeze']) for (const start of [551, 552]) {
    const { b, u, step, finish } = field({ spawn: start - 27 });
    const hits = [], releases = [];
    b.on('damaged', ({ source }) => { if (source === u) hits.push(b.tickCount); });
    b.on('unblocked', ({ blocker }) => { if (blocker === u) releases.push(b.tickCount); });
    step(start);
    assert.equal(u.swing?.at, start);
    assert.equal(u.blocking.length, 1);
    assert.ok(b.applyStatus(u, key, { duration: 1 / 30, force: true }));
    step(2);
    assert.equal(u.swing, null);
    assert.equal(u.skill.active, false);
    assert.equal(u.canAct, true);
    assert.deepEqual(hits, []);
    assert.deepEqual(releases, key === 'stun' ? [start] : []);
    step();
    assert.equal(u.swing?.at, start + 2 + allyWindup(b, u));
    finish();
  }
});

test('withdrawal or defeat before Locate cancels only the original pending cast', () => {
  for (const exit of ['retreat', 'kill']) for (const again of [true, false]) {
    const { b, u, sk, step, finish } = field({ round: 1, before: 7 });
    step();
    b[exit](u);
    assert.equal(sk.activations, 0);
    if (again) assert.ok(b.redeploy(u));
    step(2);
    assert.equal(sk.activations, again ? 1 : 0);
    assert.equal(sk.active, again);
    if (again) assert.ok(Math.abs(sk.timeLeft - (20 - 2 / 30)) < 1e-12);
    finish();
  }
});

test('a hook at Locate or expiry cannot apply the old mode to a replacement life', () => {
  for (const hook of ['skillStart', 'skillEnd']) for (const exit of ['retreat', 'kill']) {
    const { sk, u, step, finish } = field({ setup(b) {
      b.on(hook, ({ unit }) => {
        if (unit.uid === 1 && unit.alive && unit.skill.activations === 1) {
          b[exit](unit);
          b.redeploy(unit);
        }
      });
    } });
    if (hook === 'skillEnd') step(553);
    assert.equal(sk.activations, 2);
    assert.equal(sk.active, true);
    assert.equal(Math.round(u.s.atk), 1890);
    assert.equal(sk.timeLeft, hook === 'skillEnd' ? 20 - 1 / 30 : 20);
    finish();
  }
});

test('exiting between Locate and the tick hook invalidates only the pending attachment', () => {
  for (const action of ['stop', 'retreat', 'kill']) {
    let seen;
    const { sk, u, step, finish } = field({ round: 1, before: 7, setup(b) {
      b.on('tick', () => {
        if (b.tickCount !== 1) return;
        const holder = b.allyUnits.find(a => a.uid === 1);
        seen = [holder.skill.active, Math.round(holder.s.atk)];
        if (action === 'stop') holder.skill.stop();
        else { b[action](holder); b.redeploy(holder); }
      });
    } });
    step(2);
    assert.deepEqual(seen, [true, 1015]);
    const stopped = action === 'stop';
    assert.equal(sk.activations, stopped ? 1 : 2);
    assert.equal(sk.timeLeft, stopped ? 0 : 20);
    assert.equal(Math.round(u.s.atk), stopped ? 1015 : 1890);
    step();
    assert.equal(sk.timeLeft, stopped ? 0 : 20 - 1 / 30);
    finish();
  }
});

test('a stopped cast cannot attach in the later coroutine pass or replay on the next update', () => {
  for (const before of [0, 7]) {
    const { sk, u, step, finish } = field({ round: 1, before, setup(b) {
      b.on('skillStart', ({ unit }) => { if (unit.uid === 1) unit.skill.stop(); });
    } });
    if (before) assert.equal(sk.activate('manual', { free: true }), false);
    step(4);
    assert.equal(sk.activations, 1);
    assert.equal(sk.active, false);
    assert.equal(Math.round(u.s.atk), 1015);
    finish();
  }
});

test('an in-place move preserves the original birth clock, without a second cast', () => {
  for (const move of ['moveRedeploy', 'relocate']) {
    const { b, u, sk, step, finish } = field({ round: 1, before: 7 });
    assert.ok(b[move](u, 11, 8));
    step();
    assert.equal(sk.activations, 0);
    step();
    assert.equal(sk.timeLeft, 20);
    assert.ok(b[move](u, 10, 8));
    step();
    assert.equal(sk.activations, 1);
    assert.equal(sk.timeLeft, 20 - dt);
    finish();
  }
});

test('other rules, loadouts, substitutes and later entrants keep their own activation path', () => {
  const old = new DataSource({ ...data, config: { ...data.config, version: { ...data.config.version, id: 'act3autochess@V3_1' } } });
  for (const opts of [{ modeId: 'mode_multi_normal' }, { data: old }, { round: 14 }, { kind: 'unite' }]) {
    const { sk, step, finish } = field(opts);
    assert.equal(sk.timeLeft, 20);
    step();
    assert.equal(sk.timeLeft, 20 - 1 / 30);
    finish();
  }
  const reserve = field({ piece: { commandReserveFor: 2 } });
  assert.equal(reserve.u.deployed, false);
  reserve.u.deferDeploy = false;
  assert.ok(reserve.b.redeploy(reserve.u, { free: true }));
  assert.equal(reserve.sk.timeLeft, 20);
  reserve.finish();
  for (const piece of [{ skillIndex: 0 }, { skillIndex: 2 }, { standIn: true }]) {
    const { sk, u, finish } = field({ piece });
    if (piece.standIn) assert.equal(u.def.standInFor, 'char_263_skadi');
    assert.notEqual(sk.id, 'skchr_skadi_2');
    assert.equal(sk.active, false);
    finish();
  }
});
