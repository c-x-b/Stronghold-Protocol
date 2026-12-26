import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

const data = getVersionData('act3autochess@V3_1_1');
const dt = 143165440 / 2 ** 32;
const key = 'gravel:shadow';
after(() => { setGameData(null); resetData(); });

function field({ gold = false, before = 0, spawn, aspdAdd = 0, piece, ...opts } = {}) {
  setGameData(data);
  const earlier = Array.from({ length: before }, (_, i) => ({
    uid: i + 2, chessId: 'chess_char_1_02_a', row: 9 + i % 4, col: 2 + Math.floor(i / 4),
  }));
  const h = makeBattle({
    modeId: 'mode_multi_abyss', round: 6, autoFinish: false, data: new DataSource(data), hooks: [],
    units: [{ uid: 1, chessId: gold ? 'chess_char_2_06_b' : 'chess_char_2_06_a', row: 10, col: 8, ...piece }, ...earlier],
    enemies: spawn == null ? [] : [{
      key: 'enemy_1046_agent', time: spawn / 30, pos: [10, 8], mods: { hpMul: 100, speedMul: 0, atkMul: 3, aspdAdd },
    }],
    ...opts,
  });
  h.b.start();
  const u = h.unit(1);
  return { ...h, u, sk: u.skill, finish() { h.invariants(); assert.equal(h.b.errorCount, 0); } };
}

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, actual + ' != ' + expected);

test('Gravel S1 starts on deployment, attaches after one update and first gives DEF on the next', () => {
  for (const gold of [false, true]) for (const [round, before, a] of [[1, 16, 0], [1, 21, 1], [7, 16, 2]]) {
    const seen = [];
    const { b, u, sk, step, finish } = field({ gold, round, before, setup(b) {
      for (const event of ['skillStart', 'deploy']) b.on(event, ({ unit }) => {
        if (unit.uid === 1) seen.push([event, !!unit.findBuff(key), unit.s.def]);
      });
    } });
    const duration = gold ? 8 : 7, base = gold ? 363 : 281, peak = gold ? 3.4 : 2.7;
    assert.equal(sk.id, 'skchr_gravel_1');
    assert.equal(sk.activations, 1);
    assert.equal(u._openingBlock.updates, a);
    assert.deepEqual(seen, [['skillStart', false, base], ['deploy', false, base]]);
    assert.equal(b.tickCount, 0);
    for (let t = -1; t <= 2; t++) {
      if (t >= 0) step();
      const n = t + a;
      assert.equal(!!u.findBuff(key), n >= 0);
      assert.equal(sk.timeLeft, duration - Math.max(0, n) * dt);
      near(u.s.def, base * (1 + (gold && t >= 0 ? 0.08 : 0) + (n >= 1 ? peak : 0)));
    }
    finish();
  }
});

test('each one-second refresh reads the pre-debit ratio, including the last nonzero step', () => {
  for (const gold of [false, true]) for (const [round, before, a] of [[1, 7, 29], [3, 8, 30], [5, 9, 31], [6, 0, 79], [6, 1, 74]]) {
    const { b, u, sk, step, finish } = field({ gold, round, before });
    const duration = gold ? 8 : 7, peak = gold ? 3.4 : 2.7;
    const end = 30 * duration + 1 - a, ends = [];
    b.on('skillEnd', ({ unit, reason }) => { if (unit === u) ends.push([b.tickCount, reason, !!u.findBuff(key)]); });
    for (let t = -1; t <= end + 1; t++) {
      if (t >= 0) step();
      const n = t + a;
      const last = Math.max(1, Math.floor(n / 30) * 30);
      const add = t < end ? peak * (duration - (last - 1) * dt) / duration : 0;
      near(u.findBuff(key)?.mods?.defPct ?? 0, add);
      near(u.s.def, u.base.def * (1 + add + (gold && t >= 0 ? 0.08 : 0)));
      assert.equal(sk.timeLeft, t < end - 1 ? duration - n * dt : 0);
      assert.equal(sk.active, t < end - 1);
      if (t === end - 1) assert.equal(u.findBuff(key).timeLeft * 2 ** 32, duration * 4096);
    }
    assert.deepEqual(ends, [[end - 1, 'duration', true]]);
    assert.equal(!!u.findBuff('talent:gravel'), gold);
    finish();
  }
});

test('the existing Swift listener sees exactly one skill end while the last DEF modifier is still live', () => {
  for (const gold of [false, true]) for (const layers of [39, 40]) {
    const { b, u, sk, step, finish } = field({ gold, bonds: { swiftShip: { active: true, tier: 1, count: 2, layers } } });
    const seen = [];
    b.on('skillEnd', ({ unit }) => { if (unit === u) seen.push([b.tickCount, sk.active, u.s.def]); });
    const done = gold ? 161 : 131;
    step(done);
    const stream = b.rng.clone();
    // Gravel isn't a Swift member. Only the all-operator roll applies, even at zero SP cost.
    if (layers === 40) stream();
    step();
    assert.deepEqual(seen, [[done, false, u.s.def]]);
    assert.equal(b.rng.state(), stream.state());
    assert.equal(sk.spTotal, 0);
    assert.ok(u.findBuff(key)?.mods.defPct > 0);
    step(2);
    assert.equal(u.findBuff(key), null);
    assert.equal(b.rng.state(), stream.state());
    assert.equal(seen.length, 1);
    finish();
  }
});

test('the last refresh does not mutate or remove a replacement with the same key', () => {
  for (const late of [false, true]) {
    const { b, u, sk, step, finish } = field();
    let replacement;
    function replace() {
      b.removeBuff(u, key);
      replacement = b.addBuff(u, { key, duration: 2, mods: { defPct: 0.2 } });
    }
    if (late) {
      b.on('skillEnd', ({ unit }) => { if (unit === u) replace(); });
      step(132);
      assert.equal(replacement.timeLeft, 2);
    } else {
      step(11);
      replace();
      step();
      sk.stop();
    }
    step();
    assert.equal(u.findBuff(key), replacement);
    near(u.s.def, 281 * 1.2);
    finish();
  }
});

test('later deployments see the periodic effect without advancing unrelated buffs or the battle clock', () => {
  const seen = [];
  const later = Array.from({ length: 7 }, (_, i) => ({
    uid: i + 2, chessId: 'chess_char_1_02_a', row: 12 - i % 4, col: 9 + Math.floor(i / 4),
  }));
  const { u, b, finish } = field({
    units: [{ uid: 1, chessId: 'chess_char_2_06_a', row: 10, col: 8 }, ...later],
    setup(b) {
      b.on('deploy', ({ unit }) => {
        if (unit.uid === 1) b.addBuff(unit, { key: 'extra', duration: 1, mods: { defPct: 0.1, defFlat: 10 } });
        if (unit.uid === 2 || unit.uid === 8) {
          const holder = b.allyUnits.find(a => a.uid === 1);
          seen.push([holder.s.def, holder.skill.timeLeft]);
        }
      });
    },
  });
  near(seen[0][0], 291 * (1.1 + 2.7));
  near(seen[1][0], 291 * (1.1 + 2.7 * (7 - 29 * dt) / 7));
  assert.deepEqual(seen.map(x => x[1]), [7 - 4 * dt, 7 - 34 * dt]);
  assert.equal(u.findBuff('extra').timeLeft, 1);
  assert.equal(b.tickCount, 0);
  finish();
});

test('ending DEF cannot cancel either normal hit, break contact or reset the next attack', () => {
  for (const gold of [false, true]) for (const delta of [-1, 0, 1]) {
    const end = gold ? 162 : 132, due = end + delta;
    const { b, u, sk, step, finish } = field({ gold, spawn: due - 12 });
    const hits = [];
    b.on('damaged', ({ source }) => { if (source === u) hits.push([b.tickCount, sk.active]); });
    step(end - 1);
    assert.equal(u.swing?.at, due);
    const [enemy] = u.blocking;
    step(3);
    assert.equal(enemy.blockedBy, u);
    assert.deepEqual(hits, [[due, false], [due, false]]);
    step(28);
    assert.deepEqual(hits.slice(2), [[due + 28, false], [due + 28, false]]);
    finish();
  }
});

test('later enemy hits see the final fraction before expiry and the independent aura afterwards', () => {
  for (const gold of [false, true]) for (const [aspdAdd, delta] of [[150, -1], [130, 0], [110, 1]]) {
    const end = gold ? 162 : 132, hits = [];
    const { b, u, step, finish } = field({ gold, spawn: end - 13, aspdAdd });
    b.on('damaged', ({ target, amount }) => { if (target === u) hits.push([b.tickCount, amount]); });
    step(end + 2);
    const duration = gold ? 8 : 7;
    const last = delta < 0 ? (gold ? 3.4 : 2.7) * (duration - (duration * 30 - 1) * dt) / duration : 0;
    assert.equal(hits.length, 1);
    assert.equal(hits[0][0], end + delta);
    near(hits[0][1], 840 - u.base.def * (1 + last + (gold ? 0.08 : 0)));
    finish();
  }
});

test('stun, freeze and silence leave the periodic defense running across a nonlethal release', () => {
  for (const control of ['stun', 'freeze', 'silence']) {
    const { b, u, sk, step, finish } = field({ spawn: 5 });
    const releases = [];
    b.on('unblocked', ({ blocker }) => { if (blocker === u) releases.push(b.tickCount); });
    step(11);
    assert.equal(u.blocking.length, 1);
    assert.ok(b.applyStatus(u, control, { duration: 5, force: true }));
    step();
    assert.deepEqual(releases, control === 'stun' ? [11] : []);
    near(u.s.def, 281 * (1 + 2.7 * (7 - 89 * dt) / 7));
    step(121);
    assert.equal(sk.active, false);
    assert.equal(u.s.def, 281);
    finish();
  }
});

test('moving an existing holder preserves the periodic phase and stopping removes only this effect', () => {
  for (const move of ['moveRedeploy', 'relocate']) {
    const { b, u, sk, step, finish } = field({ gold: true });
    step(11);
    assert.ok(b[move](u, 11, 8));
    step();
    assert.equal(sk.activations, 1);
    near(u.s.def, 363 * (1.08 + 3.4 * (8 - 89 * dt) / 8));
    sk.stop();
    assert.equal(u.findBuff(key), null);
    near(u.s.def, 363 * 1.08);
    step(31);
    assert.equal(u.findBuff(key), null);
    finish();
  }
});

test('a pending or running opening effect cannot carry into a redeployment', () => {
  for (const exit of ['retreat', 'kill']) for (const when of ['skillStart', 'deploy', 'period', 'skillEnd']) {
    const { b, u, sk, step, finish } = field({ setup(b) {
      if (when !== 'period') b.on(when, ({ unit }) => {
        if (unit?.uid === 1 && unit.alive && unit.skill.activations === 1) {
          b[exit](unit);
          b.redeploy(unit);
        }
      });
    } });
    if (when === 'period') { step(11); b[exit](u); assert.ok(b.redeploy(u)); }
    if (when === 'skillEnd') step(132);
    assert.equal(sk.activations, 2);
    assert.equal(sk.active, true);
    assert.equal(u.buffs.filter(x => x.key === key).length, 1);
    near(u.s.def, 281 * 3.7);
    const elapsed = when === 'skillEnd' ? 1 : 0;
    near(sk.timeLeft, 7 - elapsed / 30);
    step();
    near(sk.timeLeft, 7 - (elapsed + 1) / 30);
    finish();
  }
});

test('a stop before the first attachment leaves no pending modifier or extra end event', () => {
  for (const when of ['skillStart', 'deploy']) {
    const ends = [];
    const { sk, u, step, finish } = field({ setup(b) {
      b.on(when, ({ unit }) => { if (unit.uid === 1) unit.skill.stop(); });
      b.on('skillEnd', ({ reason }) => ends.push(reason));
    } });
    step(200);
    assert.equal(sk.active, false);
    assert.equal(u.findBuff(key), null);
    assert.equal(u.s.def, 281);
    assert.deepEqual(ends, ['stopped']);
    finish();
  }
});

test('other modes, versions, later entrants and Gravel S2 keep their original behavior', () => {
  const old = new DataSource({ ...data, config: { ...data.config, version: { ...data.config.version, id: 'act3autochess@V3_1' } } });
  for (const opts of [{ modeId: 'mode_multi_normal' }, { data: old }, { round: 14 }, { kind: 'unite' }]) {
    const { sk, u, step, finish } = field(opts);
    assert.equal(sk.timeLeft, 7);
    near(u.s.def, 281 * 3.7);
    step();
    assert.equal(sk.timeLeft, 7 - 1 / 30);
    finish();
  }
  const reserve = field({ piece: { commandReserveFor: 2 } });
  assert.equal(reserve.u.deployed, false);
  reserve.u.deferDeploy = false;
  assert.ok(reserve.b.redeploy(reserve.u, { free: true }));
  assert.equal(reserve.sk.timeLeft, 7);
  near(reserve.u.s.def, 281 * 3.7);
  reserve.finish();
  const second = field({ piece: { skillIndex: 1 } });
  assert.equal(second.sk.id, 'skchr_gravel_2');
  assert.ok(second.u.s.shield > 0);
  assert.equal(second.u.findBuff(key), null);
  second.finish();
});
