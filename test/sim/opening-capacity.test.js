import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { FIXED_STEP } from '../../server/sim/constants.js';
import { DataSource } from '../../server/sim/simdata.js';
import { isPlainMelee } from '../../server/sim/battle/spawns.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

const version = getVersionData('act3autochess@V3_1_1');
const home = [9, 6], key = 'enemy_1046_agent';

function lane({ base = 1, extra = 1, buff = {}, count = 2, config = version.config, ...opts } = {}) {
  const guard = chessRec({ id: 'guard', skill: null, stats: { maxHp: 5000, atk: 0, def: 0, blockCnt: base } });
  const data = new DataSource({ config, chess: { guard }, enemies: version.enemies });
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 4, content: 'none', hooks: [], autoFinish: false,
    units: [{ uid: 1, chessId: 'guard', row: 9, col: 6 }],
    enemies: [{ key, count, pos: home, mods: { speedMul: 0 } }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1), log = [], hits = [];
  b.addBuff(u, { key: 'extra', mods: { blockCnt: extra },
    onRemove: () => log.push(['remove', u.blocking.length]),
    onExpire: () => log.push(['expire', u.blocking.length]), ...buff });
  b.on('unblocked', ({ enemy, blocker }) => {
    log.push(['release', enemy.id, blocker.blocking.length, enemy.blockedBy?.id ?? null]);
  });
  b.on('damaged', ({ source, target }) => { if (target === u) hits.push([b.tickCount, source.id]); });
  return { h, b, u, log, hits };
}

function held(opts) {
  const f = lane(opts);
  f.h.step(3);
  assert.equal(f.u.blocking.length, 2);
  return { ...f, first: f.u.blocking[0], last: f.u.blocking[1] };
}

function finish({ h, b }) {
  assert.equal(b.errorCount, 0);
  h.invariants();
}

// The first two swings start at 2 and 63 and strike at 17 and 78.
for (const at of [62, 63, 64, 78]) {
  test('removing capacity on tick ' + at + ' prevents a new swing but preserves an existing wind-up', () => {
    const f = held(), { h, b, u, first, last, log, hits } = f;
    h.step(at - b.tickCount);
    assert.equal(!!last.swing, at > 63);
    assert.equal(b.removeBuff(u, 'extra'), 1);
    assert.deepEqual(log, [['release', last.id, 1, null], ['remove', 1]]);
    assert.equal(u.blocking[0], first);
    assert.equal(first.blockedBy, u);
    assert.equal(last.blockedBy, null);
    h.step(79 - b.tickCount);
    assert.deepEqual(hits.filter(([t]) => t === 78), at > 63 ? [[78, first.id], [78, last.id]] : [[78, first.id]]);
    finish(f);
  });
}

test('the natural expiry releases before onExpire and before a second enemy wind-up', () => {
  const f = held({ buff: { duration: 63 * FIXED_STEP }, content: 'full' });
  const { h, b, last, log, u } = f;
  h.step(62 - b.tickCount);
  assert.deepEqual(log, []);
  h.step();
  assert.deepEqual(log, [['release', last.id, 1, null], ['expire', 1]]);
  assert.equal(!!last.swing, false);
  h.step(16);
  assert.equal(u.hp, 4160);
  finish(f);
});

test('every audited plain ground template releases even while idle', () => {
  const data = new DataSource(version);
  const keys = Object.keys(version.enemies).filter(id => isPlainMelee(data.getEnemy(id)));
  assert.equal(keys.length, 13);
  for (const foe of keys) {
    const f = held({ content: 'full', setup: b => b.on('enemySpawn', ({ enemy }) => { enemy.atkCd = 5; }),
      enemies: [{ key: foe, count: 2, pos: home, mods: { speedMul: 0 } }] });
    assert.equal(!!f.last.swing, false, foe);
    f.b.removeBuff(f.u, 'extra');
    assert.deepEqual(f.log, [['release', f.last.id, 1, null], ['remove', 1]], foe);
    finish(f);
  }
});

test('capacity can disappear in the block callback, before enemy actions, without a second release', () => {
  const f = lane(), { h, b, u, log } = f;
  b.on('blocked', () => { if (u.blocking.length === 2) b.removeBuff(u, 'extra'); });
  h.step(3);
  const [first, last] = b.enemies;
  assert.deepEqual(log, [['release', last.id, 1, null], ['remove', 1]]);
  assert.equal(!!first.swing, true);
  assert.equal(!!last.swing, false);
  finish(f);
});

test('losing all capacity releases newest first and does not resolve pending HP changes', () => {
  const f = held({ base: 0, extra: 2 }), { b, first, last, u, log } = f;
  const units = [u, first, last], hp = units.map(x => x.hp);
  for (const x of units) b.addBuff(x, { key: 'growth', mods: { hpPct: 1 } });
  b.removeBuff(u, 'extra');
  assert.deepEqual(log, [['release', last.id, 1, null], ['release', first.id, 0, null], ['remove', 0]]);
  assert.deepEqual(units.map(x => x.hp), hp);
  assert.deepEqual(units.map(x => x.s.maxHp), hp.map(n => n * 2));
  finish(f);
});

test('a heavy contact alone may exceed the new capacity', () => {
  const f = lane({ count: 1 }), { h, b, u, log } = f;
  b.on('enemySpawn', ({ enemy }) => { enemy.blockWeight = 2; });
  h.step(3);
  const e = b.enemies[0];
  assert.equal(e.blockedBy, u);
  b.removeBuff(u, 'extra');
  assert.deepEqual(log, [['release', e.id, 0, null], ['remove', 0]]);
  finish(f);
});

test('a release callback restoring capacity keeps the older contact and never repeats a release', () => {
  const f = held({ base: 0, extra: 2 }), { b, first, last, u, log } = f;
  b.on('unblocked', () => b.addBuff(u, { key: 'extra', mods: { blockCnt: 1 } }));
  b.removeBuff(u, 'extra');
  assert.deepEqual(log, [['release', last.id, 1, null], ['remove', 1]]);
  assert.equal(first.blockedBy, u);
  assert.equal(u.readGroundBlockStats().blockCnt, 1);
  finish(f);
});

test('a callback can release the rest and replace the deployment without losing its new contacts', () => {
  const f = held({ base: 0, extra: 2 }), { b, u, first, last, log } = f;
  const seq = u.deploySeq;
  b.on('unblocked', ({ enemy }) => {
    if (enemy !== last) return;
    b.retreat(u);
    b.redeploy(u);
    b.addBuff(u, { key: 'new', mods: { blockCnt: 2 } });
    b._checkBlock(first);
    b._checkBlock(last);
  });
  b.removeBuff(u, 'extra');
  assert.notEqual(u.deploySeq, seq);
  assert.deepEqual(log, [['release', last.id, 1, null], ['release', first.id, 0, null], ['remove', 2]]);
  assert.deepEqual(u.blocking.map(e => e.id), [first.id, last.id]);
  finish(f);
});

test('a nested capacity reduction can release the rest exactly once', () => {
  const f = lane({ base: 0 }), { h, b, u, log } = f;
  b.addBuff(u, { key: 'other', mods: { blockCnt: 1 } });
  h.step(3);
  const [first, last] = u.blocking;
  b.on('unblocked', ({ enemy }) => { if (enemy === last) b.removeBuff(u, 'other'); });
  b.removeBuff(u, 'extra');
  assert.deepEqual(log, [['release', last.id, 1, null], ['release', first.id, 0, null], ['remove', 0]]);
  finish(f);
});

test('a callback releasing another enemy leaves only the remaining volume to check', () => {
  const f = lane({ base: 0, extra: 3, count: 3 }), { b, h, u, log } = f;
  h.step(3);
  const [first, middle, last] = u.blocking;
  b.on('unblocked', ({ enemy }) => { if (enemy === last) b._unblock(first); });
  b.removeBuff(u, 'extra');
  assert.deepEqual(log, [
    ['release', last.id, 2, null], ['release', first.id, 1, null], ['release', middle.id, 0, null], ['remove', 0],
  ]);
  finish(f);
});

test('a forced replacement in a release callback never inherits the old contact', () => {
  const f = held({ base: 0, extra: 2 }), { b, u, first, last, log } = f;
  b.on('unblocked', ({ enemy }) => {
    if (enemy !== last) return;
    b._unblock(first);
    b.addBuff(u, { key: 'replace', mods: { blockCnt: 1 } });
    b._checkBlock(first);
    b.addBuff(u, { key: 'loss', mods: { blockCnt: -1 } });
  });
  b.removeBuff(u, 'extra');
  assert.deepEqual(log, [['release', last.id, 1, null], ['release', first.id, 0, null], ['remove', 1]]);
  assert.equal(first.blockedBy, u);
  f.h.step();
  assert.equal(first.blockedBy, null);
  finish(f);
});

test('a release during expiry preserves the buff snapshot and same-key replacements', () => {
  const f = held({ buff: { duration: 4 * FIXED_STEP } }), { b, h, u, log, last } = f;
  b.addBuff(u, { key: 'next', duration: FIXED_STEP, onRemove: () => log.push('removed'), onExpire: () => log.push('stale') });
  b.addBuff(u, { key: 'other', duration: FIXED_STEP, onExpire: () => log.push('other') });
  b.on('unblocked', () => {
    b.removeBuff(u, 'next');
    b.addBuff(u, { key: 'next', duration: FIXED_STEP });
    b.addBuff(u, { key: 'extra', duration: FIXED_STEP, mods: { blockCnt: 1 } });
  });
  h.step();
  assert.deepEqual(log, [['release', last.id, 1, null], 'removed', ['expire', 1], 'other']);
  assert.equal(u.findBuff('next').timeLeft, FIXED_STEP);
  assert.equal(u.findBuff('extra').timeLeft, FIXED_STEP);
  finish(f);
});

test('an expiry callback sees the current unit after a release hook redeploys it', () => {
  const observed = [];
  const f = held({ buff: { duration: 4 * FIXED_STEP, onExpire: ({ unit, buff }) => {
    observed.push([unit.deploySeq, unit.findBuff('extra') !== buff]);
  } } });
  const { b, h, u, last } = f, seq = u.deploySeq;
  b.on('unblocked', ({ enemy }) => {
    if (enemy !== last) return;
    b.retreat(u);
    b.redeploy(u);
    b.addBuff(u, { key: 'extra', duration: 1, mods: { blockCnt: 1 } });
  });
  h.step();
  assert.notEqual(u.deploySeq, seq);
  assert.deepEqual(observed, [[u.deploySeq, true]]);
  assert.equal(u.findBuff('extra').timeLeft, 1);
  finish(f);
});

test('independent stack eviction, replacement and removal without a capacity decrease leave contacts intact', () => {
  for (const refresh of ['independent', 'replace']) {
    const f = held({ buff: { refresh } }), { b, u, log } = f;
    b.addBuff(u, { key: 'extra', refresh, mods: { blockCnt: 1 } });
    b.addBuff(u, { key: 'fraction', mods: { blockCnt: 0.1 } });
    b.removeBuff(u, 'fraction');
    assert.equal(u.blocking.length, 2);
    assert.equal(log.some(([event]) => event === 'release'), false);
    finish(f);
  }
});

test('an immediate or mixed contact, special enemy or moved blocker keeps the normal ally-phase check', () => {
  for (const reason of ['forced', 'stealth', 'special', 'air', 'relocate', 'moveRedeploy', 'redeploy', 'doll', 'dollSwitching']) {
    const f = held(), { b, h, u, first, last, log } = f;
    if (reason === 'forced') { b._unblock(first); b._checkBlock(first); }
    if (reason === 'stealth') b.addBuff(first, { key: 'veil', flags: { stealth: true } });
    if (reason === 'special') first.form = 'changed';
    if (reason === 'doll' || reason === 'dollSwitching') u.trait[reason] = true;
    if (reason === 'air') {
      b._unblock(first);
      first.motion = 'FLY';
      b.addBuff(u, { key: 'air', flags: { blockFly: true } });
      b._checkBlock(first);
    }
    if (reason === 'redeploy') {
      b.retreat(u);
      b.redeploy(u);
      b.addBuff(u, { key: 'extra', mods: { blockCnt: 1 } });
      h.step();
    } else if (reason === 'relocate' || reason === 'moveRedeploy') {
      assert.ok(b[reason](u, 11, 6));
      assert.ok(b[reason](u, ...home));
      h.step(3);
    }
    assert.equal(u.blocking.length, 2, reason);
    assert.equal(last.blockedBy, u);
    log.length = 0;
    b.removeBuff(u, 'extra');
    assert.equal(u.blocking.length, 2, reason);
    h.step();
    assert.equal(u.blocking.length, 1, reason);
    assert.equal(log.filter(([event]) => event === 'release').length, 1, reason);
    finish(f);
  }
});

test('a relocation inside the deployment hook is already outside the initial position', () => {
  const f = held({ setup: b => b.on('deploy', ({ unit }) => {
    b.relocate(unit, 11, 6);
    b.relocate(unit, ...home);
  }) });
  f.b.removeBuff(f.u, 'extra');
  assert.deepEqual(f.log, [['remove', 2]]);
  f.h.step();
  finish(f);
});

test('a runtime child sharing a regular template cannot claim the original wave contact rule', () => {
  const f = lane({ count: 1 }), { b, h, u, log } = f;
  const child = h.spawn('enemy_1433_dsbasi', { pos: home, mods: { speedMul: 0 }, inTotal: true });
  h.step(3);
  assert.equal(child.blockedBy, u);
  b.removeBuff(u, 'extra');
  assert.deepEqual(log, [['remove', 2]]);
  h.step();
  finish(f);
});

test('persistent bonuses and other modes, versions and rounds retain the previous release order', () => {
  for (const opts of [{ buff: { persist: true } }, { modeId: 'mode_multi_normal' }, { round: 14 },
    { config: { version: { id: 'act3autochess@V3_1' } } }]) {
    const f = held(opts), { b, u, h, log, last } = f;
    b.removeBuff(u, 'extra');
    assert.deepEqual(log, [['remove', 2]]);
    h.step();
    assert.deepEqual(log, [['remove', 2], ['release', last.id, 1, null]]);
    finish(f);
  }
});
