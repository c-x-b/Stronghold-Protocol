import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { allyWindup, effectiveProfile } from '../../server/sim/ai.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

const data = getVersionData('act3autochess@V3_1_1');
const stepSeconds = 143165440 / 2 ** 32;
after(() => { setGameData(null); resetData(); });

function field({ gold = false, before = 0, spawn, count = 2, aspdAdd = 0, piece, ...opts } = {}) {
  setGameData(data);
  const earlier = Array.from({ length: before }, (_, i) => ({
    uid: i + 2, chessId: 'chess_char_1_02_a', row: 9 + i % 4, col: 2 + Math.floor(i / 4),
  }));
  const h = makeBattle({
    modeId: 'mode_multi_abyss', round: 6, autoFinish: false, data: new DataSource(data), hooks: [],
    units: [{ uid: 1, chessId: gold ? 'chess_char_3_20_b' : 'chess_char_3_20_a', row: 10, col: 8, ...piece }, ...earlier],
    enemies: spawn == null ? [] : [{
      key: 'enemy_1046_agent', time: spawn / 30, count, pos: [10, 8], mods: { hpMul: 100, speedMul: 0, aspdAdd },
    }],
    ...opts,
  });
  h.b.start();
  const u = h.unit(1);
  return { ...h, u, sk: u.skill, finish() { h.invariants(); assert.equal(h.b.errorCount, 0); } };
}

test('Fang S2 attaches after the first opening update, then counts only actual holder updates in both tiers', () => {
  for (const gold of [false, true]) for (const before of [0, 1]) {
    const events = [];
    const { b, u, sk, step, finish } = field({ gold, before, setup(b) {
      for (const event of ['skillStart', 'deploy', 'skillEnd']) b.on(event, ({ unit }) => {
        if (unit.uid === 1) events.push([event, b.tickCount, unit.s.blockCnt, !!effectiveProfile(unit).hitAllBlocked,
          allyWindup(b, unit)]);
      });
    } });
    const updates = before ? 74 : 79, seconds = gold ? 18 : 14;
    const end = (gold ? 541 : 421) - updates;
    assert.equal(b.tickCount, 0);
    assert.equal(b.time, 0);
    assert.equal(sk.id, 'skchr_fang2_2');
    assert.equal(sk.activations, 1);
    assert.equal(sk.timeLeft, seconds - (updates - 1) * stepSeconds);
    assert.deepEqual(events.map(e => e.slice(0, 4)), [['skillStart', 0, 1, false], ['deploy', 0, 1, false]]);
    assert.equal(u.s.blockCnt, 2);
    assert.equal(effectiveProfile(u).hitAllBlocked, true);
    assert.ok(allyWindup(b, u) > events[0][4]);
    const atk = u.s.atk, def = u.s.def;
    step(end);
    assert.equal(sk.timeLeft * 2 ** 32, gold ? 73728 : 57344);
    assert.equal(u.s.blockCnt, 2);
    step();
    assert.equal(sk.active, false);
    assert.equal(sk.timeLeft, 0);
    assert.equal(u.s.blockCnt, 1);
    assert.ok(u.s.atk < atk && u.s.def < def);
    assert.deepEqual(events[2], ['skillEnd', end, 1, false, events[0][4]]);
    step();
    assert.equal(events.length, 3);
    finish();
  }
});

test('a final opening deployment attaches after its own next object pass, even beyond the preparation window', () => {
  for (const [before, a, delay] of [[21, 1, 0], [16, 0, 0], [22, 0, 2]]) {
    const { b, u, step, finish } = field({ round: 1, before, spawn: 0, count: 1 });
    if (delay) {
      step(delay - 1);
      assert.equal(u.deployed, false);
      step();
    }
    const sk = u.skill;
    assert.equal(u._openingBlock.updates, a - delay);
    assert.equal(sk.timeLeft, 14);
    assert.equal(u.s.blockCnt, 1 + a);
    step();
    assert.equal(u.s.blockCnt, 2);
    assert.equal(sk.timeLeft, 14 - a * stepSeconds);
    step(31 - a);
    assert.equal(b.tickCount, delay + 32 - a);
    assert.equal(u.swing, null);
    step();
    assert.ok(u.swing?.prof.hitAllBlocked);
    finish();
  }
});

test('withdrawing before a late opening mode attaches invalidates the queued attachment', () => {
  for (const replace of [false, true]) {
    const { b, u, step, finish } = field({ round: 1, before: 22 });
    step(2);
    const mode = u.skill._openingMode;
    assert.equal(mode.attached, false);
    b.retreat(u);
    if (replace) assert.ok(b.redeploy(u));
    step(2);
    assert.equal(mode.attached, false);
    assert.equal(u.deployed, replace);
    finish();
  }
});

test('Fang S2 drops an excess contact before it can start its next attack but keeps an existing lock', () => {
  for (const aspdAdd of [2, 0, -2]) {
    // At 281 + 79 the opening poll is due. The second enemy swing would start at 341, 342 or 343.
    const { b, u, step, finish } = field({ spawn: 281, aspdAdd });
    const events = [], hits = [];
    b.on('unblocked', ({ enemy }) => events.push(['release', b.tickCount, !!enemy.swing, u.s.blockCnt, u.blocking.length]));
    b.on('skillEnd', ({ unit }) => { if (unit === u) events.push(['end', b.tickCount]); });
    b.on('damaged', ({ source, target }) => { if (target === u && b.tickCount >= 341) hits.push(source.id); });
    step(342);
    const [first, last] = u.blocking;
    assert.ok(first && last);
    assert.equal(!!last.swing, aspdAdd === 2);
    step();
    assert.deepEqual(events, [['release', 342, aspdAdd === 2, 1, 1], ['end', 342]]);
    assert.equal(last.blockedBy, null);
    assert.equal(first.blockedBy, u);
    step(20);
    assert.deepEqual(hits, aspdAdd === 2 ? [first.id, last.id] : [first.id]);
    finish();
  }
});

test('only unissued attacks of the old mode are cancelled, including a strike due on the expiry step', () => {
  for (const count of [1, 2]) for (const due of [341, 342, 343]) {
    const { b, u, step, finish } = field({ spawn: due - 16, count });
    const hits = [];
    b.on('damaged', ({ source, target }) => { if (source === u) hits.push([b.tickCount, target.id]); });
    step(341);
    assert.equal(u.swing?.at, due);
    assert.equal(u.swing.targets.length, count);
    step(2);
    assert.equal(u.swing, null);
    assert.equal(b._attackCommit?.has(u.id) ?? false, false);
    assert.deepEqual(hits, due === 341 ? b.enemies.map(e => [341, e.id]) : []);
    step();
    assert.equal(u.swing?.at, 343 + allyWindup(b, u));
    assert.equal(u.swing.targets.length, 1);
    assert.equal(!!u.swing.prof.hitAllBlocked, false);
    step(allyWindup(b, u));
    assert.equal(hits.length, (due === 341 ? count : 0) + 1);
    finish();
  }
});

test('the default selector cannot search on the mode restart, even when Fang was idle', () => {
  const { b, u, step, finish } = field({ spawn: 342, count: 1 });
  step(343);
  assert.equal(u.swing, null);
  assert.equal(b._attackCommit?.has(u.id) ?? false, false);
  step();
  assert.ok(u.swing);
  finish();
});

test('stun and freeze do not cancel the attached mode, and exiting control takes one state update', () => {
  for (const control of ['stun', 'freeze']) for (const released of [341, 342, 343, 344]) {
    const { b, u, sk, step, finish } = field({ spawn: 332, count: 1 });
    step(341);
    assert.equal(u.blocking.length, 1);
    assert.ok(b.applyStatus(u, control, { duration: (released - 340) * stepSeconds, force: true }));
    assert.equal(u.blocking.length, control === 'stun' ? 0 : 1);
    step();
    assert.equal(sk.timeLeft * 2 ** 32, 57344);
    assert.equal(u.s.blockCnt, 2);
    step();
    assert.equal(sk.active, false);
    assert.equal(u.s.blockCnt, 1);
    step(released - 341);
    assert.equal(u.canAct, true);
    assert.equal(u.swing, null);
    step();
    assert.equal(u.swing?.at, released + 2 + allyWindup(b, u));
    finish();
  }
});

test('an earlier control which has cleared by the end of Born does not delay the first search', () => {
  // Seven successful deployments precede Fang. At R1 she has 29 updates before DP unlocks.
  for (const gold of [false, true]) for (const length of [0, 2, 3, 4]) {
    const { b, u, sk, step, finish } = field({ gold, round: 1, before: 7, spawn: 0, count: 1 });
    assert.equal(u._openingBlock.updates, 29);
    if (length) assert.ok(b.applyStatus(u, 'freeze', { duration: length * stepSeconds }));
    const first = length < 3 ? 3 : length + 1;
    step(first);
    assert.equal(u.swing, null);
    assert.equal(sk.timeLeft, (gold ? 18 : 14) - (28 + first) * stepSeconds);
    step();
    assert.equal(u.swing?.at, first + allyWindup(b, u));
    finish();
  }
});

test('control seen before the container tick interrupts even a strike due on the last controlled update', () => {
  for (const key of ['stun', 'freeze']) {
    const { b, u, step, finish } = field({ spawn: 325 });
    const hits = [];
    b.on('damaged', ({ source }) => { if (source === u) hits.push(b.tickCount); });
    step(341);
    assert.equal(u.swing?.at, 341);
    // Arrange for removal by this very container pass, independently of the status clock.
    assert.ok(b.applyStatus(u, key, { duration: stepSeconds }));
    step();
    assert.equal(u.canAct, true);
    assert.deepEqual(hits, []);
    assert.equal(u.swing, null);
    step();
    assert.equal(u.swing, null);
    step();
    assert.ok(u.swing);
    finish();
  }
});

test('other action locks cannot gain a control recovery update from a cached stat read', () => {
  for (const read of [false, true]) for (const key of ['sleep', 'levitate', 'custom']) {
    const { b, u, step, finish } = field({ spawn: 342, count: 1 });
    step(342);
    if (key === 'custom') b.addBuff(u, { key, flags: { stun: true }, duration: stepSeconds });
    else assert.ok(b.applyStatus(u, key, { duration: stepSeconds }));
    if (read) assert.equal(u.canAct, false);
    step(2);
    assert.ok(u.swing);
    finish();
  }
});

test('an opening mode consumes the exact remaining step and retains a positive Q32 remainder', () => {
  for (const raw of [143165440, 143165441]) {
    const { sk, u, step, finish } = field();
    sk.timeLeft = raw / 2 ** 32;
    step();
    assert.equal(sk.timeLeft * 2 ** 32, raw - 143165440);
    assert.equal(u.s.blockCnt, raw === 143165440 ? 1 : 2);
    step();
    assert.equal(sk.active, false);
    finish();
  }
});

test('an explicit end or a new life during deployment cannot inherit the pending opening cast', () => {
  for (const hook of ['deploy', 'skillStart']) for (const action of ['stop', 'retreat', 'kill']) {
    const { u, sk, step, finish } = field({ setup(b) {
      b.on(hook, ({ unit }) => {
        if (unit.skill.activations !== 1) return;
        if (action === 'stop') unit.skill.stop();
        else { b[action](unit); assert.ok(b.redeploy(unit)); }
      });
    } });
    assert.equal(sk.active, action !== 'stop');
    assert.equal(sk.activations, action === 'stop' ? 1 : 2);
    assert.equal(sk.timeLeft, action === 'stop' ? 0 : 14);
    assert.equal(u.s.blockCnt, action === 'stop' ? 1 : 2);
    step();
    assert.equal(sk.timeLeft, action === 'stop' ? 0 : 14 - 1 / 30);
    finish();
  }
});

test('moving the same life preserves the original cast and never replays its opening recovery', () => {
  for (const move of ['moveRedeploy', 'relocate']) {
    const { b, u, sk, step, finish } = field();
    step(3);
    assert.ok(b[move](u, 11, 8));
    assert.equal(sk.activations, 1);
    assert.equal(sk.timeLeft, 14 - 81 * stepSeconds);
    step(340);
    assert.equal(sk.active, false);
    finish();
  }
});

test('a stop after successful output keeps the damage and cannot start a second attack in that update', () => {
  const { b, u, sk, step, finish } = field({ spawn: 1 });
  const hits = [];
  b.on('damaged', ({ source, target }) => { if (source === u) hits.push(target.id); });
  b.on('attack', ({ attacker }) => { if (attacker === u) sk.stop(); });
  step(18);
  assert.deepEqual(hits, b.enemies.map(e => e.id));
  assert.equal(u.swing, null);
  step();
  assert.equal(u.swing?.targets.length, 1);
  finish();
});

test('another operator recovers once per own opening update and sees Fang attached on its deployment', () => {
  const observed = [];
  const { b, unit, sk, step, finish } = field({
    units: [
      { uid: 1, chessId: 'chess_char_3_20_a', row: 10, col: 6 },
      { uid: 2, chessId: 'chess_char_1_01_a', row: 10, col: 7 },
    ],
    setup(b) {
      b.on('deploy', ({ unit }) => {
        if (unit.uid === 2) {
          const fang = b.allyUnits.find(u => u.uid === 1);
          observed.push([fang.s.blockCnt, fang.skill.timeLeft]);
        }
      });
    },
  });
  assert.deepEqual(observed, [[2, 14 - 4 * stepSeconds]]);
  const other = unit(2).skill;
  assert.equal(other.spType, 'time');
  assert.equal(other.spTotal, 2);
  assert.ok(Math.abs(other.spProgress - 14 / 30) < 1e-5);
  assert.equal(sk.spTotal, 0);
  assert.equal(b.tickCount, 0);
  step();
  assert.ok(Math.abs(other.spProgress - 15 / 30) < 1e-5);
  finish();
});

test('an expiry cannot clear or finish a new cast from a release or skillEnd callback', () => {
  for (const hook of ['unblocked', 'skillEnd']) for (const action of ['retreat', 'kill']) {
    const { b, u, sk, step, events, finish } = field({ before: 1, spawn: 337 });
    const ends = [];
    b.on('skillEnd', ({ unit, reason }) => { if (unit === u) ends.push(reason); });
    b.on(hook, () => {
      if (sk.activations === 1 && u.alive) { b[action](u); b.redeploy(u); }
    });
    step(348);
    assert.equal(sk.activations, 2);
    assert.equal(sk.active, true);
    assert.equal(u.s.blockCnt, 2);
    assert.deepEqual(ends, hook === 'unblocked' ? [] : ['duration']);
    assert.deepEqual(events.filter(e => e[0] === 'skill' && e[1] === u.id).map(e => e[2]), [1, 1]);
    finish();
  }
});

test('a stopped mode clears an old swing and cannot tick into a redeployment', () => {
  const { b, u, sk, step, finish } = field({ spawn: 1 });
  step(4);
  assert.ok(u.swing);
  sk.stop();
  assert.equal(u.swing, null);
  assert.equal(u.s.blockCnt, 1);
  b.retreat(u);
  assert.ok(b.redeploy(u));
  assert.equal(sk.timeLeft, 14);
  step(340);
  assert.equal(sk.active, true);
  assert.equal(u.s.blockCnt, 2);
  finish();
});

test('other deployment paths, skills and rulesets keep their original timing', () => {
  const old = new DataSource({ ...data, config: { ...data.config, version: { ...data.config.version, id: 'act3autochess@V3_1' } } });
  for (const options of [{ modeId: 'mode_multi_normal' }, { data: old }, { round: 14 }, { kind: 'unite' }]) {
    const { u, sk, step, finish } = field(options);
    assert.equal(sk.timeLeft, 14);
    assert.equal(u.s.blockCnt, 2);
    step();
    assert.equal(sk.timeLeft, 14 - 1 / 30);
    finish();
  }
  const reserve = field({ piece: { commandReserveFor: 42 } });
  assert.equal(reserve.u.deployed, false);
  reserve.u.deferDeploy = false;
  assert.ok(reserve.b.redeploy(reserve.u, { free: true }));
  assert.equal(reserve.u.skill.timeLeft, 14);
  assert.equal(reserve.u.s.blockCnt, 2);
  reserve.finish();
  const first = field({ piece: { skillIndex: 0 } });
  assert.equal(first.sk.id, 'skchr_fang2_1');
  assert.equal(first.u.s.blockCnt, 1);
  first.finish();
});
