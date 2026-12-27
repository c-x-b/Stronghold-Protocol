import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

after(resetData);

const ids = [
  '1000_gopro_2', '1007_slime', '1046_agent', '1071_dftman', '1325_cbgpro', '1325_cbgpro_2',
  '1381_winman', '1381_winman_2', '1401_pogpro_2', '1428_lrsoul', '1433_dsbasi', '1433_dsbasi_2', '10073_mpcar',
].map(id => 'enemy_' + id);
const { config, enemies } = getVersionData('act3autochess@V3_1_1');
const guard = chessRec({ id: 'guard', skill: null, stats: { maxHp: 100000, atk: 0, def: 0, blockCnt: 1 } });
const data = new DataSource({ config, chess: { guard }, enemies });

function lane(x, y, { key = ids[2], tiles = [[6, 9]], ...opts } = {}) {
  const blocks = [], releases = [];
  const h = makeBattle({
    data, modeId: 'mode_multi_abyss', round: 4, content: 'full', hooks: [], autoFinish: false, seed: 1,
    units: tiles.map(([col, row], i) => ({ uid: i + 1, chessId: 'guard', row, col })),
    enemies: [{ key, count: 1, pos: [Math.fround(y), Math.fround(x)], mods: { speedMul: 0 } }], ...opts,
  });
  const { b } = h;
  b.on('blocked', ({ blocker }) => blocks.push([b.tickCount, blocker.uid]));
  b.on('unblocked', ({ blocker }) => releases.push([b.tickCount, blocker.uid]));
  b.start();
  h.step(2);
  const e = h.enemy(), u = h.unit(1);
  assert.equal(e.x, Math.fround(x));
  assert.equal(e.y, Math.fround(y));
  assert.deepEqual(blocks, []);
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, e, u, blocks, releases, check };
}

test('ordinary wave contacts include equality and round each float operation separately', () => {
  // The first ten positions have at most four decimals. The next three x values
  // are consecutive floats giving the preceding, exact and next squared radius.
  const cases = [
    [6.0002, 9.7071, true], [6.0003, 9.7071, true], [6.0004, 9.7071, false],
    [6.7071, 9.0003, true], [5.2929, 8.9997, true], [5.7285, 9.6529, false],
    [6, 9, true], [6.5, 9.5, false], [6.5, 9.4999, true], [6.71, 9, false],
    [6.030099391937256, 9.706459045410156, true],
    [6.030099868774414, 9.706459045410156, true],
    [6.030100345611572, 9.706459045410156, false],
    [6.589099884033203, 9.391090393066406, false],
  ];
  for (const key of ids) for (const [x, y, expected] of cases) {
    const h = lane(x, y, { key });
    assert.equal(h.e._lockBlockerLife, true);
    h.step();
    assert.equal(h.e.blockedBy === h.u, expected, key + ' at ' + x + ', ' + y);
    h.step();
    assert.equal(h.e.blockedBy === h.u, expected);
    assert.deepEqual(h.blocks, expected ? [[2, 1]] : []);
    h.check();
  }
});

test('absolute map coordinates round before subtraction without changing the stored position', () => {
  for (const [x, y, expected] of [[6.049, 9.7054, false], [6.7071, 9, true]]) {
    const h = lane(x, y);
    h.e.x = x;
    h.e.y = y;
    assert.equal(h.b._checkBlock(h.e, 'opening'), expected);
    assert.deepEqual([h.e.x, h.e.y], [x, y]);
    h.check();
  }
});

test('a boundary poll checks ground eligibility without settling pending HP changes', () => {
  for (const flags of [{}, { float: true }, { levitate: true }, { unblockable: true }]) {
    const h = lane(6.0003, 9.7071);
    const { b, u, e } = h;
    const before = [u.hp, e.hp];
    b.addBuff(e, { key: 'enemy-growth', flags, mods: { hpPct: 1 } });
    b.addBuff(u, { key: 'ally-growth', mods: { hpPct: 1 } });
    assert.equal(b._checkBlock(e, 'opening'), !Object.keys(flags).length);
    assert.deepEqual([u.hp, e.hp], before);
    h.check();
  }
});

test('an eligible earlier deployment wins a simultaneous poll up to the inclusive boundary', () => {
  for (const [x, owner] of [[6.707, 1], [6.7071, 1], [6.7072, 4]]) {
    const h = lane(x, 9.0003, { tiles: [[6, 9], [7, 12], [7, 11], [7, 9]] });
    assert.ok(h.unit(1).deploySeq < h.unit(4).deploySeq);
    h.step();
    assert.deepEqual(h.blocks, [[2, owner]]);
    assert.equal(h.e.blockedBy, h.unit(owner));
    h.check();
  }
});

test('the boundary changes neither capacity polling nor release and interruption on contact', () => {
  const h = lane(6.0003, 9.7071);
  const { b, e, u } = h;
  b.addBuff(u, { key: 'off', mods: { blockCnt: -1 }, duration: 12 });
  h.step();
  b.removeBuff(u, 'off');
  h.step(2);
  assert.deepEqual(h.blocks, []);
  b.on('blocked', () => { if (b.tickCount === 5) b.applyStatus(u, 'stun', { duration: 1 }); });
  h.step();
  assert.deepEqual(h.blocks, [[5, 1]]);
  assert.deepEqual(h.releases, [[5, 1]]);
  assert.equal(e.blockedBy, null);
  assert.deepEqual(u.blocking, []);
  b.removeBuff(u, 'stun');
  h.step(3);
  assert.deepEqual(h.blocks, [[5, 1], [8, 1]]);
  e.x = 7;
  h.step(3);
  assert.equal(e.blockedBy, u);
  b.retreat(u);
  assert.equal(e.blockedBy, null);
  assert.deepEqual(h.releases, [[5, 1], [12, 1]]);
  h.check();
});

test('immediate checks, nonstandard contacts and other fields retain their original comparison', () => {
  const old = new DataSource({ ...data.raw, config: { version: { id: 'act3autochess@V3_1' } } });
  for (const opts of [{ modeId: 'mode_multi_normal' }, { round: 14 }, { data: old }]) {
    const h = lane(6.0003, 9.7071, opts);
    assert.ok(!h.u._openingBlock);
    h.step();
    assert.deepEqual(h.blocks, []);
    h.check();
  }
  for (const state of ['immediate', 'moved', 'form', 'displaced', 'child']) {
    const h = lane(6.0003, 9.7071);
    const { b, u, e } = h;
    if (state === 'moved') {
      assert.ok(b.relocate(u, 9, 7));
      assert.ok(b.relocate(u, 9, 6));
    }
    if (state === 'form') e.form = 'variant';
    if (state === 'displaced') e.unbalanceUntil = b.time + 1;
    const target = state === 'child' ? h.spawn(ids[2], { pos: [e.y, e.x], inTotal: true }) : e;
    assert.equal(b._checkBlock(target, state === 'immediate' ? 'immediate' : 'opening'), false, state);
    assert.deepEqual(h.blocks, []);
    h.check();
  }
});

test('a close contact moves radially over 0.2 fixed-point seconds', () => {
  for (const [x, y, tx, ty] of [[6.25, 9, 6.5, 9], [5.85, 9.2, 5.7, 9.4], [6, 9, 6, 9], [6.625, 9, 6.625, 9]]) {
    const h = lane(x, y);
    for (let i = 0; i <= 7; i++) {
      h.step();
      const t = Math.min(i / 6, 1);
      assert.equal(h.e.blockedBy, h.u);
      assert.ok(Math.abs(h.e.x - (x + (tx - x) * t)) < 0.000002, 'x at step ' + i);
      assert.ok(Math.abs(h.e.y - (y + (ty - y) * t)) < 0.000002, 'y at step ' + i);
    }
    h.check();
  }
});

test('enemy release stops interpolation in place and a new contact starts from there', () => {
  for (const ticks of [0, 2, 5]) {
    const h = lane(6.125, 9), { b, e, u } = h;
    h.step(1 + ticks);
    const x = e.x;
    b.applyStatus(e, 'sleep', { duration: 1 });
    h.step(7);
    assert.equal(e.x, x);
    assert.equal(e.blockedBy, null);
    b.removeBuff(e, 'sleep');
    assert.ok(b._checkBlock(e));
    assert.equal(e.blockedBy, u);
    h.step(3);
    assert.ok(Math.abs(e.x - (x + 6.5) / 2) < 0.000001);
    h.check();
  }
});

test('clearing a blocker does not kill the enemy tween or restore the contact', () => {
  for (const retreat of [false, true]) {
    const h = lane(5.75, 9), { b, e, u } = h;
    h.step(2);
    if (retreat) b.retreat(u);
    else b.applyStatus(u, 'stun', { duration: 1 });
    h.step(5);
    assert.equal(e.blockedBy, null);
    assert.equal(e.x, 5.5);
    assert.deepEqual(u.blocking, []);
    h.check();
  }
});

test('simultaneous contacts check the stable destination and cannot keep a cancelled move', () => {
  const key = ids[2];
  const h = lane(6.2, 9, { enemies: [6.2, 6.25, 5.75].map(x =>
    ({ key, count: 1, pos: [9, Math.fround(x)], mods: { speedMul: 0 } })) });
  h.b.addBuff(h.u, { key: 'extra', mods: { blockCnt: 2 } });
  const [first, crowded, other] = h.b.enemies;
  h.b.on('blocked', ({ enemy }) => {
    if (enemy === other) h.b.applyStatus(other, 'sleep', { duration: 1 });
  });
  h.step(7);
  assert.equal(first.x, Math.fround(6.4999995));
  h.step(); // Six fixed steps are just short of the single-precision duration.
  assert.equal(first.x, 6.5);
  assert.equal(crowded.x, 6.25); // unresolved crowd adjustment stays out of this path
  assert.equal(other.blockedBy, null);
  assert.equal(other.x, 5.75);
  h.check();
});
