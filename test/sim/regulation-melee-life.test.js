// Ordinary enemy melee locks its blocker's life when the swing starts. A replacement can be
// the next target, but is never the recipient of the previous swing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { attackWindup } from '../../server/sim/ai.js';
import { isPlainMelee } from '../../server/sim/battle/spawns.js';
import { chessRec, enemyRec, makeBattle } from '../helpers/battleHarness.js';

const version = getVersionData('act3autochess@V3_1_1');
const guard = chessRec({ id: 'guard', skill: null, stats: { atk: 0, def: 0, blockCnt: 1 } });
const key = 'enemy_1046_agent';
const home = [9, 6], far = [11, 3];

function lane({ foe = key, runtime = false, config = version.config, extra = false, ...opts } = {}) {
  const data = new DataSource({ config, chess: { guard }, enemies: version.enemies });
  const units = [{ uid: 1, chessId: 'guard', row: 9, col: 6 }];
  if (extra) units.push({ uid: 2, chessId: 'guard', row: 11, col: 8 });
  const spawn = { key: foe, pos: home, mods: { speedMul: 0 } };
  const h = makeBattle({ data, units, enemies: runtime ? [] : [spawn], content: 'none', autoFinish: false,
    modeId: 'mode_multi_abyss', round: 4, hooks: [], ...opts });
  const { b } = h;
  const hits = [], starts = [], attacks = [];
  b.on('damaged', ({ source, target }) => { if (source?.side === 'enemy') hits.push([b.tickCount, target.uid, target.deploySeq]); });
  b.on('enemyAttackStart', ({ targets }) => starts.push([b.tickCount, targets.length]));
  b.on('attack', ({ attacker }) => { if (attacker.side === 'enemy') attacks.push(b.tickCount); });
  b.start();
  if (runtime) h.spawn(foe, { ...spawn, inTotal: true });
  const u = h.unit(1);
  assert.ok(h.runUntil(() => h.enemy()?.swing, 1));
  const e = h.enemy(), wind = Math.round(attackWindup(e) * 30);
  assert.equal(e.blockedBy, u);
  assert.deepEqual(e.swing?.targets, [u]);
  return { h, b, e, u, other: h.unit(2), hits, starts, attacks, wind, due: b.tickCount - 1 + wind };
}

function leave({ b, u }, tile, killed = false) {
  const seq = u.deploySeq;
  if (killed) b.kill(u);
  else b.retreat(u);
  assert.ok(!u.alive);
  assert.ok(b.redeploy(u, { tile }));
  assert.notEqual(u.deploySeq, seq);
}

function finish({ h, b }) {
  h.invariants();
  assert.equal(b.errorCount, 0);
}

test('the current enemy table matches only the inspected single-event melee templates', () => {
  const data = new DataSource(version);
  const matched = Object.keys(version.enemies).filter((id) => isPlainMelee(data.getEnemy(id)));
  assert.deepEqual(matched.sort(), [
    'enemy_1000_gopro_2', 'enemy_1007_slime', 'enemy_1046_agent', 'enemy_1071_dftman',
    'enemy_1325_cbgpro', 'enemy_1325_cbgpro_2', 'enemy_1381_winman', 'enemy_1381_winman_2',
    'enemy_1401_pogpro_2', 'enemy_1428_lrsoul', 'enemy_1433_dsbasi', 'enemy_1433_dsbasi_2', 'enemy_10073_mpcar',
  ].sort());
  for (const foe of matched) {
    const f = lane({ foe, content: 'full' });
    leave(f, far);
    f.h.step(f.due - f.b.tickCount + 1);
    assert.deepEqual(f.hits, [], foe);
    assert.equal(f.e.atkCd, 0, foe);
    finish(f);
  }
});

test('an aliased template or a plugin copy does not opt into official melee timing', () => {
  const copy = 'enemy_12345_copy', plugin = 'enemy_x_test_copy';
  const data = new DataSource({ enemies: {
    [copy]: { ...version.enemies[key], key: copy },
    [plugin]: { ...version.enemies[key], key: plugin, spine: plugin },
  } });
  assert.equal(isPlainMelee(data.getEnemy(copy)), false);
  assert.equal(isPlainMelee(data.getEnemy(plugin)), false);
  const token = new DataSource({ enemies: { [key]: { ...version.enemies[key], tokenOnly: true } } });
  assert.equal(isPlainMelee(token.getEnemy(key)), false);
});

test('a replacement elsewhere never takes the old swing, including a return just before the damage frame', () => {
  for (const when of ['early', 'previous tick', 'strike tick']) {
    const f = lane(), { b, h, u, e, due, hits, starts, attacks } = f;
    if (when !== 'early') h.step(due - b.tickCount - (when === 'previous tick' ? 1 : 0));
    leave(f, far);
    h.step(due - b.tickCount);
    assert.ok(e.swing);
    h.step();
    assert.deepEqual(hits, []);
    assert.deepEqual(starts, [[due, 0]]);
    assert.deepEqual(attacks, []);
    assert.equal(h.eventsOf('atk').filter((a) => a[1] === e.id).length, 0);
    assert.equal(e.stats.attacks, 0);
    assert.equal(e.lastAttackAt, -Infinity);
    assert.equal(e.atkCd, 0);
    assert.equal(e.swing, null);

    assert.ok(e.atkStandUntil <= b.time);
    assert.equal(u.hp, u.s.maxHp);
    finish(f);
  }
});

test('a new blocker already in place starts a full new wind-up on the missed frame', () => {
  for (const change of ['retreat', 'kill', 'different unit']) {
    const f = lane({ extra: true }), { b, h, u, other, e, due, wind, starts, attacks, hits } = f;
    const next = change === 'different unit' ? other : u;
    if (next === other) {
      b.retreat(u, { permanent: true });
      assert.ok(b.relocate(next, ...home));
    } else leave(f, home, change === 'kill');
    h.step(due - b.tickCount);
    assert.equal(e.blockedBy, next);
    h.step();
    assert.deepEqual(hits, []);
    assert.deepEqual(starts, [[due, 0]]);
    assert.equal(e.swing.at, due + wind);
    assert.ok(e.swing);
    assert.deepEqual(e.swing?.targets, [next]);
    h.step(wind);
    assert.deepEqual(hits, [[due + wind, next.uid, next.deploySeq]]);
    assert.deepEqual(attacks, [due + wind]);
    assert.ok(e.atkCd > 0 && e.atkCd < e.s.intervalExact);
    finish(f);
  }
});

test('contact made after the missed frame waits for the next enemy update to start the new swing', () => {
  const f = lane(), { b, h, e, u, due, wind, hits } = f;
  h.step(due - b.tickCount);
  leave(f, home);
  assert.equal(e.blockedBy, null);
  h.step();
  assert.equal(e.blockedBy, u);
  assert.equal(e.swing, null);
  assert.equal(e.atkCd, 0);
  h.step(wind + 1);
  assert.deepEqual(hits, [[due + 1 + wind, 1, u.deploySeq]]);
  finish(f);
});

test('a downed target with no replacement clears the cooldown without a strike or a retry', () => {
  const f = lane(), { b, h, e, u, due, attacks } = f;
  b.kill(u);
  h.step(due - b.tickCount + 1);
  assert.equal(e.swing, null);
  assert.equal(e.atkCd, 0);
  assert.deepEqual(attacks, []);
  finish(f);
});

test('the retry also locks one life, including two exits at the same battle time', () => {
  const f = lane(), { b, h, e, due, wind, hits, starts } = f;
  h.step(due - b.tickCount);
  leave(f, home);
  assert.ok(b._checkBlock(e));
  b.on('tick', () => leave(f, far), { once: true });
  h.step();
  assert.ok(e.swing);
  h.step(wind);
  assert.deepEqual(starts, [[due, 0], [due + wind, 0]]);
  assert.deepEqual(hits, []);
  assert.equal(e.atkCd, 0);
  finish(f);
});

test('losing contact, relocating and moving without exit preserve the original target', () => {
  for (const change of ['release', 'relocate', 'moveRedeploy']) {
    const f = lane({ extra: true }), { b, h, u, other, e, due, hits } = f;
    const seq = u.deploySeq;
    if (change === 'release') {
      h.step(due - b.tickCount);
      b.addBuff(u, { key: 'off', flags: { noBlock: true }, duration: 1 });
      b.releaseBlocked(u);
    } else {
      assert.ok(b[change](u, ...far));
      assert.equal(u.deploySeq !== seq, change === 'moveRedeploy');
      assert.ok(b.relocate(other, ...home));
      h.step(due - b.tickCount);
      assert.equal(e.blockedBy, other);
    }
    h.step();
    assert.deepEqual(hits, [[due, 1, u.deploySeq]]);
    finish(f);
  }
});

test('an exit in a strike hook invalidates the old lock, an exit after the strike does not undo it', () => {
  for (const hook of ['enemyAttackStart', 'beforeAttack', 'attack']) {
    const f = lane(), { b, h, u, e, due, hits } = f;
    const seq = u.deploySeq;
    b.on(hook, (c) => { if ((c.enemy || c.attacker) === e) leave(f, far); });
    h.step(due - b.tickCount + 1);
    assert.notEqual(u.deploySeq, seq);
    assert.deepEqual(hits, hook === 'attack' ? [[due, 1, seq]] : []);
    assert.equal(e.atkCd > 0, hook === 'attack');
    finish(f);
  }
});

test('a real interruption takes precedence and cannot restart during the strike callback', () => {
  for (const cause of ['stun', 'palsy', 'disarm', 'release', 'no capacity']) {
    const f = lane(), { b, h, u, e, due, starts, hits } = f;
    leave(f, home);
    if (cause === 'palsy') b.addBuff(e, { key: 'palsy', stacks: 1, duration: 4 });
    else b.on('enemyAttackStart', () => {
      if (cause === 'release') b.releaseBlocked(u);
      else if (cause === 'no capacity') b.addBuff(u, { key: 'off', mods: { blockCnt: -1 }, duration: 1 });
      else b.applyStatus(e, cause, { duration: 1 });
    });
    h.step(due - b.tickCount + 1);
    assert.deepEqual(starts, [[due, 0]]);
    assert.deepEqual(hits, []);
    assert.equal(e.swing, null);
    if (cause === 'palsy') {
      assert.ok(!e.findBuff('palsy'));
      assert.ok(e.atkCd > 0 && e.atkCd < e.s.intervalExact);
    }
    finish(f);
  }
});

test('a same-tick capacity loss keeps only the first contact eligible for a retry', () => {
  for (const first of [true, false]) {
    const f = lane(), { b, h, u, e, due } = f;
    leave(f, home);
    b.addBuff(u, { key: 'extra', mods: { blockCnt: 1 }, duration: 3 });
    const passive = h.spawn('enemy_test', { pos: home, def: enemyRec({ atk: 0, speed: 0 }) });
    assert.ok(b._checkBlock(first ? e : passive));
    assert.ok(b._checkBlock(first ? passive : e));
    b.on('enemyAttackStart', () => b.removeBuff(u, 'extra'));
    h.step(due - b.tickCount + 1);
    assert.equal(!!e.swing, first);
    assert.equal(e.blockedBy === u, first);
    finish(f);
  }
});

test('a token never uses the operator life rule', () => {
  const f = lane({ units: [{ kind: 'token', uid: 1, tokenId: 'wall', row: 9, col: 6,
    def: { name: 'wall', stats: { maxHp: 2000, atk: 0, blockCnt: 1 } } }] });
  const { b, h, u, e, due, attacks } = f;
  b.retreat(u);
  h.step(due - b.tickCount + 1);
  assert.deepEqual(attacks, []);
  assert.equal(e.atkCd, 0);
  finish(f);
});

test('content-resolved shots, alternate selectors and wave overrides retain native empty swings', () => {
  for (const change of ['defer', 'selector', 'override']) {
    const f = lane({ setup(b) {
      if (change === 'override') b.enemyOverrides = { [key]: { skills: [] } };
      b.on('enemySpawn', ({ enemy }) => {
        if (change === 'defer') enemy.profile.deferHit = true;
        if (change === 'selector') enemy.profile.canTarget = () => true;
      });
    } });
    const { b, h, u, e, due, attacks } = f;
    b.retreat(u);
    h.step(due - b.tickCount + 1);
    assert.deepEqual(attacks, []);
    assert.equal(e.atkCd, 0);
    finish(f);
  }
});

test('non-default abilities, runtime spawns and other fields drop targets from earlier deployments', () => {
  for (const opts of [{ foe: 'enemy_1116_liprr' }, { foe: 'enemy_1043_zomsbr' }, { runtime: true },
    { modeId: 'mode_multi_normal' }, { modeId: 'mode_single_abyss' }, { kind: 'unite' }, { round: 14 },
    { config: { version: { id: 'act3autochess@V3_1' } } }]) {
    const f = lane(opts), { b, h, hits, due } = f;
    leave(f, far);
    h.step(due - b.tickCount + 1);
    assert.deepEqual(hits, []);
    finish(f);
  }
});
