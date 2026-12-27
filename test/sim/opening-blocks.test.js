import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chessRec, enemyRec, makeBattle, checkInvariants } from '../helpers/battleHarness.js';
import { DataSource, getDefaultSource } from '../../server/sim/simdata.js';

function lane({ version = 'act3autochess@V3_1_1', cols = [6], rows = [], ...opts } = {}) {
  const chess = {}, blocks = [];
  const skills = [null, { spType: 'INCREASE_WHEN_ATTACK' }, { spType: 'INCREASE_WITH_TIME' }];
  const units = cols.map((col, i) => {
    const id = 'guard_' + i;
    chess[id] = chessRec({ id, skill: skills[i % 3], stats: { blockCnt: 1, atk: 0 } });
    return { chessId: id, row: rows[i] ?? 9, col, uid: i + 1 };
  });
  const data = new DataSource({ config: { version: { id: version } }, chess }, getDefaultSource());
  const h = makeBattle({ modeId: 'mode_multi_abyss', round: 2, content: 'none', data, units, autoFinish: false, ...opts });
  h.b.on('blocked', ({ blocker }) => blocks.push([h.b.tickCount, blocker.uid]));
  h.b.start();
  assert.equal(h.b.errorCount, 0);
  const foe = (col = 6, spec = {}) => h.spawn('enemy_test', { pos: [9, col], def: enemyRec({ speed: 0, ...spec }) });
  return { ...h, blocks, foe };
}

// Successful placement order 4, 3, 2, 1. Only 4 and 1 reach the shared contact:
// 73 and 58 preparation updates put both on the tick 17 poll.
function overlap(opts = {}) {
  const h = lane({ round: 4, cols: [6, 6, 6, 5], rows: [9, 11, 12, 9], ...opts });
  h.step(17);
  return h;
}

test('simultaneous opening polls give the contact to the earlier deployment even when farther away', () => {
  for (const col of [5.6, 5.4]) {
    const h = overlap(), e = h.foe(col);
    assert.ok(h.unit(4).deploySeq < h.unit(1).deploySeq);
    h.step();
    assert.deepEqual(h.blocks, [[17, 4]]);
    assert.equal(e.blockedBy, h.unit(4));
    assert.deepEqual(h.unit(1).blocking, []);
    checkInvariants(h.b);
  }
});

test('a shared contact just after the simultaneous poll waits for the next deployment-ordered poll', () => {
  for (const entry of [16, 17, 18]) for (const withdraw of [false, true]) {
    const h = lane({ round: 4, cols: [6, 6, 6, 5], rows: [9, 11, 12, 9] });
    h.step(entry);
    const e = h.foe(5.6);
    const due = entry > 17 ? 20 : 17;
    h.step(due - entry);
    assert.equal(e.blockedBy, null);
    assert.deepEqual(h.blocks, []);
    if (withdraw) h.b.retreat(h.unit(4));
    h.step();
    const winner = withdraw ? 1 : 4;
    assert.deepEqual(h.blocks, [[due, winner]]);
    assert.equal(e.blockedBy, h.unit(winner));
    checkInvariants(h.b);
  }
});

test('an earlier operator must still be eligible on its original deployment and due this tick', () => {
  for (const reason of ['full', 'stunned', 'redeployed', 'off phase']) {
    const h = reason === 'off phase' ? lane({ cols: [6, 5] }) : overlap();
    const first = h.unit(reason === 'off phase' ? 2 : 4);
    if (reason === 'full') assert.ok(h.b._checkBlock(h.foe(5)));
    if (reason === 'stunned') assert.ok(h.b.applyStatus(first, 'stun'));
    if (reason === 'redeployed') { h.b.kill(first); assert.ok(h.b.redeploy(first)); }
    const e = h.foe(5.4);
    h.step(reason === 'off phase' ? 2 : 1);
    assert.equal(e.blockedBy, h.unit(1), reason);
    checkInvariants(h.b);
  }
});

test('an interrupted contact releases on the same tick without leaving a second block on the sleeper', () => {
  const h = overlap(), e = h.foe(5.6), releases = [];
  h.b.on('blocked', () => { if (h.b.tickCount === 17) h.b.applyStatus(e, 'sleep'); });
  h.b.on('unblocked', ({ blocker }) => releases.push([h.b.tickCount, blocker.uid]));
  h.step();
  assert.deepEqual(releases, [[17, 4]]);
  assert.equal(e.blockedBy, null);
  assert.deepEqual(h.unit(4).blocking, []);
  assert.deepEqual(h.unit(1).blocking, []);
  h.b.removeBuff(e, 'sleep');
  h.step(3);
  assert.deepEqual(h.blocks, [[17, 4], [20, 4]]);
  checkInvariants(h.b);
});

test('explicit refreshes and earlier versions keep choosing the nearest blocker', () => {
  for (const explicit of [true, false]) {
    const h = overlap(explicit ? {} : { version: 'act3autochess@V3_1' }), e = h.foe(5.6);
    if (explicit) assert.ok(h.b._checkBlock(e));
    h.step();
    assert.equal(e.blockedBy, h.unit(1));
    assert.deepEqual(h.blocks, [[17, 1]]);
    checkInvariants(h.b);
  }
});

test('a shared field does not compare the opening deployments of different players', () => {
  const players = [5, 6].map((col, seat) => ({
    playerId: 'p' + seat, seat, units: [{ uid: seat + 1, chessId: 'guard_0', row: 9, col }],
  }));
  const h = overlap({ players }), e = h.foe(5.6);
  h.step();
  assert.deepEqual(h.blocks, [[17, 2]]);
  assert.equal(e.blockedBy, h.unit(2));
  checkInvariants(h.b);
});

test('each successful opening deployment has its own block phase, regardless of skill or recovery type', () => {
  // Column order 3, 5, 7 gives 67, 62, 57 updates before tick zero. A failed placement adds no gap.
  const h = lane({ cols: [7, 3, 5, 3] });
  assert.equal(h.unit(4).deployed, false);
  for (const col of [3, 5, 7]) h.foe(col);
  h.step(3);
  assert.deepEqual(h.blocks, [[0, 1], [1, 3], [2, 2]]);
  checkInvariants(h.b);
});

test('the poll precedes enemy attacks and movement, with no second check after moving into contact', () => {
  const h = lane();
  const u = h.unit(1), hp = u.hp;
  h.step(2);
  const e = h.foe(6.71, { speed: 1.2, atk: 500 });
  h.step(); // tick 2: outside at the poll, then walks inside
  assert.ok(e.x < 6.707 && e.x > 6.6);
  h.step(2);
  assert.equal(e.blockedBy, null);
  assert.equal(u.hp, hp);
  const x = e.x;
  h.step(); // tick 5: melee can attack immediately
  assert.deepEqual(h.blocks, [[5, 1]]);
  assert.equal(e.x, x);
  assert.ok(u.hp < hp);
  checkInvariants(h.b);
});

test('empty, disabled and full polls consume their turn, including for a stationary stunned enemy', () => {
  for (const reason of ['empty', 'disabled', 'full']) {
    const h = lane(), u = h.unit(1);
    const held = reason === 'full' ? h.foe() : null;
    if (held) assert.ok(h.b._checkBlock(held));
    if (reason === 'disabled') h.b.addBuff(u, { key: 'off', flags: { noBlock: true }, duration: 5 });
    let e = reason === 'empty' ? null : h.foe();
    h.step(3);
    if (held) h.b.kill(held);
    if (reason === 'disabled') h.b.removeBuff(u, u.findBuff('off'));
    if (!e) e = h.foe();
    assert.ok(h.b.applyStatus(e, 'stun', { duration: 2 }));
    h.step(2);
    assert.equal(e.blockedBy, null, reason);
    h.step();
    assert.equal(e.blockedBy, u, reason);
    checkInvariants(h.b);
  }
});

test('the explicit raid refresh can check contact on or between ordinary polls', () => {
  for (const tick of [2, 3]) {
    const h = lane();
    h.step(tick);
    const e = h.foe();
    assert.ok(h.b._checkBlock(e));
    assert.equal(e.blockedBy, h.unit(1));
    h.step();
    h.b.kill(e);
    const next = h.foe();
    h.step(5 - h.b.tickCount);
    assert.equal(next.blockedBy, null);
    h.step();
    assert.deepEqual(h.blocks, [[tick, 1], [5, 1]]);
    checkInvariants(h.b);
  }
});

test('a withdrawal releases immediately and only an operator still due this tick can take over', () => {
  for (const after of [false, true]) {
    const h = lane({ cols: [5, 6] });
    const released = [];
    h.b.on('unblocked', ({ blocker }) => released.push([h.b.tickCount, blocker.uid]));
    const e = h.foe(5.6);
    h.step(2);
    assert.equal(e.blockedBy, h.unit(2));
    if (after) h.b.on('tick', () => { if (h.b.tickCount === 2) h.b.retreat(h.unit(2)); });
    else h.b.retreat(h.unit(2));
    h.step();
    assert.equal(e.blockedBy, after ? null : h.unit(1));
    assert.deepEqual(released, [[2, 2]]);
    h.step(3);
    assert.deepEqual(h.blocks, [[1, 2], [after ? 5 : 2, 1]]);
    checkInvariants(h.b);
  }
});

test('a contact interrupted on its own tick releases both sides and waits for the next poll', () => {
  for (const reason of ['stun', 'sleep', 'capacity']) {
    const h = lane(), u = h.unit(1), e = h.foe();
    const releases = [];
    h.b.on('unblocked', () => releases.push(h.b.tickCount));
    h.b.on('blocked', () => {
      if (h.b.tickCount !== 2) return;
      if (reason === 'capacity') h.b.addBuff(u, { key: reason, mods: { blockCnt: -1 } });
      else h.b.applyStatus(reason === 'sleep' ? e : u, reason);
    });
    h.step(3);
    assert.deepEqual(releases, [2], reason);
    assert.equal(e.blockedBy, null);
    assert.deepEqual(u.blocking, []);
    h.b.removeBuff(reason === 'sleep' ? e : u, reason);
    h.step(2);
    assert.equal(e.blockedBy, null);
    h.step();
    assert.deepEqual(h.blocks, [[2, 1], [5, 1]]);
    assert.equal(e.blockedBy, u);
    checkInvariants(h.b);
  }
});

test('a replacement, a summon and a stage device retain their per-step checks', () => {
  const h = lane({ flat: { crates: [[9, 4]] } });
  const u = h.unit(1);
  h.b.kill(u);
  assert.ok(h.b.redeploy(u));
  const token = h.b.spawnToken(u, 'token_10028_vigil_wolf', 9, 8, {
    def: { name: 'guard token', stats: { maxHp: 1000, atk: 0, blockCnt: 1 } },
  });
  assert.ok(token?.deployed);
  const a = h.foe(), b = h.foe(8), c = h.foe(4);
  h.step();
  assert.equal(a.blockedBy, u);
  assert.equal(b.blockedBy, token);
  assert.equal(c.blockedBy?.kind, 'device');
  checkInvariants(h.b);
});

test('air blocking and enemies already present at deployment stay on the original path', () => {
  let early;
  const h = lane({ cols: [4, 6], setup(b) {
    b.on('deploy', ({ unit }) => {
      if (unit.uid === 1) early = b.spawnEnemy('enemy_test', { pos: [9, 6], def: enemyRec({ speed: 0 }) });
    });
  } });
  h.b.addBuff(h.unit(1), { key: 'air', flags: { blockFly: true }, duration: 2 });
  const fly = h.foe(4, { motion: 'FLY' });
  assert.ok(fly.isFlying);
  h.step();
  assert.equal(early.blockedBy, h.unit(2));
  assert.equal(fly.blockedBy, h.unit(1));
  checkInvariants(h.b);
});

test('a block callback leaves pending HP changes on unrelated enemies until their own updates', () => {
  const h = lane({ cols: [4, 6, 8] });
  const first = h.foe(8, { atk: 500 });
  const others = [h.foe(4), h.foe(8.8), h.foe(2), h.foe(8, { motion: 'FLY' })];
  let seen;
  h.b.on('blocked', ({ enemy }) => {
    if (enemy === first) for (const e of others) h.b.addBuff(e, { key: 'growth', mods: { hpPct: 1 } });
  });
  h.b.on('enemyAttackStart', ({ enemy }) => {
    if (enemy === first) seen = others.map((e) => e.hp);
  });
  h.step();
  assert.deepEqual(seen, [5000, 5000, 5000, 5000]);
  assert.deepEqual(others.map((e) => e.hp), [10000, 10000, 10000, 10000]);
  checkInvariants(h.b);
});

test('a poll sees a fresh block count without applying a pending change to allied HP', () => {
  // Only guards 3 and 6 poll at tick zero. The first contact changes allied HP
  // and capacity before the second contact, both before the first enemy attacks.
  for (const [col, change, expected] of [[8.8, 0, null], [8, -0.51, null], [8, -0.5, 6]]) {
    const h = lane({ cols: [3, 4, 5, 6, 7, 8] });
    const first = h.foe(5, { atk: 500 }), offPhase = h.foe(3), other = h.foe(col);
    const allies = [h.unit(1), h.unit(4), h.unit(6)];
    let seen;
    h.b.on('blocked', ({ enemy }) => {
      if (enemy !== first) return;
      for (const u of allies) h.b.addBuff(u, { key: 'growth', mods: { hpPct: 1, blockCnt: change } });
    });
    h.b.on('enemyAttackStart', ({ enemy }) => {
      if (enemy === first) seen = allies.map((u) => u.hp);
    });
    h.step();
    assert.deepEqual(seen, [2000, 2000, 2000]);
    assert.equal(offPhase.blockedBy, null);
    assert.equal(other.blockedBy?.uid ?? null, expected);
    assert.deepEqual(allies.map((u) => u.hp), [4000, 4000, 4000]);
    checkInvariants(h.b);
  }
});

test('a ground poll respects hover, grounding, levitation and enemy block immunity', () => {
  const h = lane();
  const hovering = h.foe(), lifted = h.foe(), immune = h.foe(), grounded = h.foe(6, { motion: 'FLY' });
  h.b.addBuff(hovering, { key: 'hover', flags: { float: true } });
  h.b.addBuff(lifted, { key: 'lift', flags: { groundbind: true, levitate: true } });
  h.b.addBuff(immune, { key: 'immune', flags: { unblockable: true } });
  h.b.addBuff(grounded, { key: 'grounded', flags: { groundbind: true } });
  h.step(3);
  for (const e of [hovering, lifted, immune]) assert.equal(e.blockedBy, null);
  assert.equal(grounded.blockedBy, h.unit(1));
  assert.deepEqual(h.blocks, [[2, 1]]);
  checkInvariants(h.b);
});

test('other modes, rounds and versions keep the per-step contact rule', () => {
  for (const opts of [{ round: 0 }, { round: 14 }, { kind: 'unite' }, { modeId: 'mode_multi_normal' },
    { version: 'act3autochess@V3_1' }, { version: 'act2autochess' }, { version: 'act1autochess' }]) {
    const h = lane(opts);
    const e = h.foe(6.71, { speed: 1.2 });
    h.step();
    assert.equal(e.blockedBy, h.unit(1));
    assert.deepEqual(h.blocks, [[0, 1]]);
    checkInvariants(h.b);
  }
});

test('a due blocker takes the nearest fitting enemy regardless of arrival order', () => {
  for (const reverse of [false, true]) {
    const h = lane(), u = h.unit(1);
    const [a, b] = (reverse ? [6.3, 5.4] : [5.4, 6.3]).map(x => h.foe(x));
    const heavy = h.foe(6.1);
    heavy.blockWeight = 2;
    h.step(3);
    assert.deepEqual(u.blocking.map(e => e.id), [reverse ? a.id : b.id]);
    assert.equal(heavy.blockedBy, null);
    checkInvariants(h.b);
  }
});

test('each due blocker ranks the remaining enemies from its own tile', () => {
  const h = overlap(), shared = h.foe(5.6), close = h.foe(5.2);
  h.step();
  assert.deepEqual(h.blocks, [[17, 4], [17, 1]]);
  assert.equal(close.blockedBy, h.unit(4));
  assert.equal(shared.blockedBy, h.unit(1));
  checkInvariants(h.b);
});

test('an interrupted selection does not refill until the next poll or transfer to a new life', () => {
  for (const replace of [false, true]) {
    const h = lane(), u = h.unit(1), far = h.foe(6.6), near = h.foe(6.2);
    h.b.on('blocked', ({ enemy }) => {
      if (h.b.tickCount !== 2) return;
      h.b.applyStatus(enemy, 'sleep');
      if (replace) h.b.retreat(u);
    });
    h.step(3);
    assert.equal(near.blockedBy, null);
    assert.equal(far.blockedBy, null);
    assert.deepEqual(u.blocking, []);
    if (!replace) {
      h.step(3);
      assert.equal(far.blockedBy, u);
    }
    checkInvariants(h.b);
  }
});

test('volume selection skips a non-fitting middle candidate and stops if the blocker retreats', () => {
  for (const interrupt of [false, true]) {
    const h = lane(), u = h.unit(1);
    h.b.addBuff(u, { key: 'capacity', mods: { blockCnt: 1 } });
    const far = h.foe(6.6), heavy = h.foe(6.4), near = h.foe(6.2);
    heavy.blockWeight = 2;
    if (interrupt) h.b.on('blocked', () => h.b.retreat(u));
    h.step(3);
    assert.equal(heavy.blockedBy, null);
    assert.equal(near.blockedBy, interrupt ? null : u);
    assert.equal(far.blockedBy, interrupt ? null : u);
    assert.equal(h.blocks.length, interrupt ? 1 : 2);
    checkInvariants(h.b);
  }
});
