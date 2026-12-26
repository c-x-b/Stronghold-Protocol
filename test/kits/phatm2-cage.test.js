import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ version = 'act3autochess@V3_1_1', gold = false, beforeFirst, ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 11, autoFinish: false,
    units: [{ uid: 1, chessId: gold ? 'chess_char_6_07_b' : 'chess_char_6_07_a', skillIndex: 2,
      row: 10, col: 4, dir: 'RIGHT' }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.skill.opReadyAt = Infinity;
  assert.ok(u.skill.activate('test', { free: true }));
  const spawn = () => h.spawn('enemy_1046_agent', { pos: [10, 6], mods: { speedMul: 0, hpMul: 100 } });
  const burst = e => b.emit('elementBurst', { element: 'neural', target: e });
  const first = spawn();
  beforeFirst?.({ b, u, first, spawn });
  burst(first);
  const cage = first.blockedBy;
  assert.equal(cage?.defId, 'token_10055_phatm2_mndclv');
  b.dealDamage(first, cage, { amount: 50, type: 'phys' });
  assert.equal(cage.hp, 2);
  const log = [];
  for (const name of ['unblocked', 'blocked']) b.on(name, ({ enemy, blocker }) => {
    if (blocker === cage) log.push([name, enemy.id, cage.hp]);
  });
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, u, spawn, first, cage, burst, log, check };
}

test('a second burst on a damaged cage releases and recaptures its sole enemy at full HP', () => {
  for (const gold of [false, true]) {
    const { b, u, cage, first, step, log, check } = field({ gold });
    step();
    assert.equal(cage.hp, 2);
    assert.deepEqual(log, []);
    first.elem.neural = 999;
    b.dealElementDamage({ source: u, target: first, amount: 10, element: 'neural' });
    assert.deepEqual(log, [['unblocked', first.id, 2], ['blocked', first.id, 3]]);
    assert.equal(first.blockedBy, cage);
    assert.equal(cage.s.blockCnt, 1);
    check();
  }
});

test('refresh drops an out-of-tile block and recomputes weight without stealing other contacts', () => {
  const { u, first, cage, spawn, burst, check } = field();
  first.x++;
  const heavy = spawn(), air = spawn(), held = spawn();
  heavy.blockWeight = 3;
  air.motion = 'FLY';
  held.blockedBy = u;
  u.blocking.push(held);
  burst(heavy);
  assert.equal(first.blockedBy, null);
  assert.equal(held.blockedBy, u);
  assert.deepEqual(cage.blocking.map(e => e.id), [heavy.id, air.id]);
  assert.equal(cage.s.blockCnt, 4);
  check();
});

test('a free cage recovers even with no eligible enemy, then leaves on its normal check', () => {
  const { b, cage, first, burst, log, step, check } = field();
  b.addBuff(first, { key: 'skip', flags: { unblockable: true } });
  burst(first);
  assert.deepEqual(log, [['unblocked', first.id, 2]]);
  assert.deepEqual([first.blockedBy, cage.hp, cage.s.blockCnt], [null, 3, 0]);
  step();
  assert.ok(!cage.alive);
  check();
});

test('an interruption on release prevents both recovery and reacquisition', () => {
  for (const remove of [false, true]) {
    const { b, cage, first, burst, u, log, check } = field();
    b.on('unblocked', () => {
      if (remove) b.retreat(u);
      else b.addBuff(cage, { key: 'control', flags: { noBlock: true } });
    });
    burst(first);
    assert.deepEqual(log, [['unblocked', first.id, 2]]);
    assert.equal(first.blockedBy, null);
    if (remove) assert.ok(!cage.alive);
    else assert.deepEqual([cage.hp, cage.s.blockCnt], [2, 0]);
    check();
  }
});

test('neither a new cast nor the previous rulesets rebuild an existing contact', () => {
  for (const opts of [{}, { round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const { b, first, cage, u, burst, log, check } = field(opts);
    if (Object.keys(opts).length) burst(first);
    else {
      u.skill.end('test');
      b.addBuff(first, { key: 'neuralBurst', duration: 2 });
      assert.ok(u.skill.activate('test', { free: true }));
    }
    assert.deepEqual(log, []);
    assert.equal(cage.hp, 2);
    assert.equal(first.blockedBy, cage);
    check();
  }
});

test('after a refresh only the new occupant attacks the cage', () => {
  const { b, u, first, cage, spawn, burst, runUntil, check } = field();
  first.x++;
  const next = spawn();
  burst(next);
  const targets = [];
  const hp = u.hp;
  b.on('enemyAttackStart', c => targets.push([c.enemy.id, c.targets[0].id]));
  assert.ok(runUntil(() => cage.hp < cage.s.maxHp, 3));
  assert.deepEqual(targets[0], [next.id, cage.id]);
  assert.equal(u.hp, hp);
  check();
});

test('S3 cage uses the same single-precision inclusive radius on first capture and refresh', () => {
  for (const refresh of [false, true]) {
    const setup = ({ b, spawn }) => {
      const at = (x, y) => Object.assign(spawn(), { x, y });
      const near = at(6.6, 10);
      near.motion = 'FLY';
      near.blockWeight = 3;
      const edge = at(6.0003, 10.7071); // float square sum equals the limit
      const outside = at(6.0004, 10.7071);
      const corner = at(5.5, 9.5); // same rounded tile, outside the circle
      const asleep = at(5.4, 10);
      b.addBuff(asleep, { key: 'asleep', flags: { sleep: true } });
      return { near, edge, outside, corner, asleep };
    };
    let group;
    const h = field({ beforeFirst(ctx) { if (!refresh) group = setup(ctx); } });
    if (refresh) {
      group = setup(h);
      h.burst(h.first);
    }
    const { near, edge, outside, corner, asleep } = group;
    assert.equal(near.blockedBy, h.cage);
    assert.equal(edge.blockedBy, h.cage);
    assert.equal(h.cage.s.blockCnt, 5);
    for (const e of [outside, corner, asleep]) assert.equal(e.blockedBy, null);
    h.check();
  }
});

test('a destroyed cage no longer attaches contacts during the same search', () => {
  for (const refresh of [false, true]) {
    const { b, cage, first, spawn, burst, check } = field();
    const anchor = refresh ? first : spawn();
    if (!refresh) anchor.x = 5;
    const next = spawn();
    next.x = anchor.x - 0.6;
    let changed = false;
    b.on('blocked', ({ blocker, enemy }) => {
      if (enemy !== anchor) return;
      changed = true;
      b.retreat(blocker, { permanent: true });
    });
    burst(anchor);
    assert.ok(changed);
    assert.equal(next.blockedBy, null);
    assert.equal(anchor.blockedBy, null);
    if (refresh) assert.equal(cage.s.blockCnt, 0);
    check();
  }
});

test('cages outside regulation keep tile-based contact on spawn and refresh', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    let near, corner;
    const h = field({ ...opts, beforeFirst({ spawn }) {
      near = spawn();
      near.x = 6.6;
      corner = spawn();
      corner.x = 5.5;
      corner.y = 9.5;
    } });
    assert.equal(near.blockedBy, null);
    assert.equal(corner.blockedBy, h.cage);
    h.burst(h.first);
    assert.equal(near.blockedBy, null);
    assert.equal(corner.blockedBy, h.cage);
    h.check();
  }
});

test('S3 cage publishes each added weight before registration and clears it before release', () => {
  for (const gold of [false, true]) {
    const seen = [];
    const { first, burst, cage, check } = field({ gold, beforeFirst({ b, spawn }) {
      spawn().blockWeight = 2;
      b.on('blocked', ({ blocker }) => seen.push(blocker.s.blockCnt));
      b.on('unblocked', ({ blocker }) => seen.push(blocker.s.blockCnt));
    } });
    assert.deepEqual(seen, [1, 3]);
    burst(first);
    assert.deepEqual(seen, [1, 3, 0, 0, 1, 3]);
    assert.equal(cage.s.blockCnt, 3);
    check();
  }
});

test('a registration callback cannot add a new enemy or carry the search into another cage life', () => {
  for (const replace of [false, true]) {
    const { first, b, cage, spawn, burst, check } = field();
    const next = spawn(), replacement = spawn();
    let late;
    b.on('blocked', ({ blocker, enemy }) => {
      if (enemy !== first) return;
      late = spawn();
      replacement.deploySeq++;
      if (replace) {
        blocker.deploySeq++;
        b.releaseBlocked(blocker);
      }
    });
    burst(first);
    assert.equal(late.blockedBy, null);
    assert.equal(replacement.blockedBy, null);
    assert.equal(next.blockedBy, replace ? null : cage);
    assert.equal(cage.s.blockCnt, replace ? 1 : 2);
    check();
  }
});
