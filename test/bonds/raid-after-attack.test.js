import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const d = getVersionData(version);
  setGameData(d);
  const h = makeBattle({ data: new DataSource(d), modeId: 'mode_multi_abyss', round: 4, autoFinish: false,
    units: [{ uid: 1, chessId: 'chess_char_4_21_a', skillIndex: 2, row: 10, col: 4, dir: 'RIGHT' }],
    bonds: { raidShip: { active: true, count: 2, tier: 1, layers: 85 } }, ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.skill.opReadyAt = Infinity;
  u.skill.setSpTotal(0);
  const enemy = col => h.spawn('enemy_1046_agent', { pos: [10, col], mods: { speedMul: 0, hpMul: 100 } });
  const near = enemy(5);
  enemy(8);
  const hits = [], jumps = [];
  b.on('attack', ({ attacker }) => {
    if (attacker !== u) return;
    hits.push(b.tickCount);
    b.kill(near);
  });
  b.on('death', ({ unit, reason }) => {
    if (unit === u && reason === 'raid') jumps.push(b.tickCount);
  });
  function jumpAt(tick, active = false) {
    h.step(tick - b.tickCount);
    assert.equal(u.skill.active, active);
    assert.deepEqual(jumps, []);
    h.step();
    assert.deepEqual(jumps, [tick]);
    h.invariants();
    assert.equal(b.errorCount, 0);
  }
  return { ...h, u, near, hits, jumpAt };
}

test('Raid idleness starts at the end of the attack, distinct from both strike and cooldown', () => {
  for (const [slow, hit, end, cycle, jump] of [[false, 15, 50, 50, 362], [true, 22, 75, 100, 377]]) {
    const { u, b, step, hits, jumpAt } = field();
    if (slow) b.addBuff(u, { key: 'slow', mods: { aspd: -75 } });
    step();
    assert.equal(u.swing.at, hit);
    assert.equal(Math.round(u.atkCd / b.dt), cycle);
    step(end - 1);
    assert.deepEqual(hits, [hit]);
    assert.equal(Math.round(u.lastAttackAt / b.dt), hit);
    assert.equal(u._raidAttack.last(), -Infinity);
    step();
    assert.equal(Math.round(u._raidAttack.last() / b.dt), end);
    jumpAt(jump);
    assert.equal(u._raidAttack.last(), -Infinity); // the new deployment has its own marker
  }
});

test('control and the start of a skill lead interrupt recovery before its natural end', () => {
  for (const cast of [true, false]) {
    const { u, b, step, hits, jumpAt } = field();
    step(21);
    assert.deepEqual(hits, [15]);
    if (cast) assert.ok(u.skill.activate('test', { free: true }));
    else b.applyStatus(u, 'stun', { duration: 0.2 });
    step();
    assert.equal(Math.round(u._raidAttack.last() / b.dt), 21);
    jumpAt(332, cast);
  }
});

test('the attack callback also marks an interrupted windup with no damage', () => {
  const { u, b, step, near, hits, jumpAt } = field();
  step(5);
  assert.equal(u.swing.at, 15);
  b.kill(near);
  assert.ok(u.skill.activate('test', { free: true }));
  jumpAt(317, true);
  assert.deepEqual(hits, []);
});

test('the S3 attack has its own recovery and the idle route can still jump while S3 is active', () => {
  const { u, step, hits, jumpAt } = field();
  assert.ok(u.skill.activate('test', { free: true }));
  step(96);
  assert.deepEqual(hits, [60]);
  assert.equal(Math.round(u._raidAttack.last() * 30), 95);
  jumpAt(407, true);
  assert.equal(u.skill.active, false);
});

test('the attack marker applies only to verified clips on the regular board', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }, { round: 14 },
    { units: [{ uid: 1, chessId: 'chess_char_4_21_a', skillIndex: 0, row: 10, col: 4 }] }]) {
    const { u } = field(opts);
    assert.equal(u._raidAttack, undefined);
  }
});

test('a control interruption records once even while the next several updates still cannot attack', () => {
  for (const [cut, jump] of [[16, 317], [17, 332], [7, 317]]) {
    const { u, b, step, near, hits, jumpAt } = field();
    step(cut);
    if (near.alive) b.kill(near);
    b.applyStatus(u, 'stun', { duration: 1 });
    step(51);
    assert.deepEqual(hits, cut < 15 ? [] : [15]);
    assert.equal(Math.round(u._raidAttack.last() / b.dt), cut);
    jumpAt(jump); // at 317, the 301st update passes and the 300th does not
  }
});

test('loss of contact and an unavailable skill do not interrupt a started melee clip', () => {
  const { b, u, near, step, hits } = field();
  near.x = u.x;
  b._checkBlock(near);
  assert.equal(near.blockedBy, u);
  step(5);
  assert.equal(u.skill.activate('test'), false);
  b.applyStatus(near, 'sleep', { duration: 3 });
  assert.equal(near.blockedBy, null);
  step(46);
  assert.equal(near.alive, true);
  assert.deepEqual(hits, []);
  assert.equal(Math.round(u._raidAttack.last() / b.dt), 50);
});

test('a poll on the natural end frame still sees the preceding marker, before OnCastEnd', () => {
  for (const [start, jump] of [[191, 542], [192, 242]]) {
    const { b, u, step, hits, jumpAt } = field();
    u.atkCd = start * b.dt;
    step(242);
    assert.deepEqual(hits, [start + 15]);
    jumpAt(jump);
  }
});

test('an explicit interruption before the same poll immediately replaces the pending callback', () => {
  const { b, u, step, jumpAt } = field();
  u.atkCd = 193 * b.dt;
  step(242);
  assert.ok(u.skill.activate('test', { free: true }));
  assert.equal(u._raidAttack.last(), b.time);
  jumpAt(557, true);
});
