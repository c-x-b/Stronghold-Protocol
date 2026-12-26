import { COLS } from '../../server/sim/constants.js';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ id = '3_22_a', skillIndex = 0, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const h = makeBattle({
    data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 6, autoFinish: false, hooks: [],
    units: [{ uid: 1, chessId: 'chess_char_' + id, row: 10, col: 4, skillIndex, dir: 'RIGHT' }],
    ...opts,
  });
  const { b } = h;
  b.start();
  const u = h.unit(1), checks = [], hits = [], shots = [];
  const find = b.enemiesInKeys;
  b.enemiesInKeys = function(keys, unit, profile) {
    const targets = find.call(this, keys, unit, profile);
    if (unit === u && keys === u.rangeKeys && profile === u.profile) checks.push(b.tickCount);
    return targets;
  };
  b.on('attack', ({ attacker }) => { if (attacker === u) shots.push(b.tickCount); });
  b.on('damaged', ({ source }) => { if (source === u) hits.push(b.tickCount); });
  const spawn = (x = 6, end = 2, speedMul = 0) => h.spawn('enemy_1046_agent', {
    pos: [10, x], route: { start: [10, x], end: [10, end], motion: 'WALK', checkpoints: [] },
    mods: { hpMul: 100, atkMul: 0, speedMul },
  });
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, u, checks, shots, hits, spawn, check };
}

test('the opening lock reads the position before a later enemy moves in or out', () => {
  for (const entering of [true, false]) {
    const h = field();
    const { u, b } = h;
    const edge = Math.max(...u.rangeKeys.filter(k => Math.floor(k / COLS) === 10).map(k => k % COLS)) + 0.6;
    const e = h.spawn(edge + (entering ? 0.001 : -0.001), entering ? 2 : 11, 2);
    assert.ok(u.deploySeq < e.deploySeq);
    h.step();
    assert.equal(e.x < edge, entering);
    assert.deepEqual(h.checks, [0]);
    if (entering) {
      assert.equal(u.swing, null);
      h.step(2);
      assert.equal(u.swing, null);
      h.step();
      assert.deepEqual(h.checks, [0, 3]);
    }
    assert.equal(u.swing.targets[0], e);
    assert.equal(u.swing.at, b.tickCount - 1 + 12);
    h.check();
  }
});

test('a stationary target is locked, released and hit on separate updates', () => {
  const h = field();
  const e = h.spawn();
  h.step();
  assert.deepEqual(h.checks, [0]);
  assert.equal(h.u.swing.targets[0], e);
  assert.equal(h.u.swing.at, 12);
  h.step(12);
  assert.deepEqual(h.shots, [12]);
  assert.deepEqual(h.hits, []);
  // At ten tiles per second the sixth movement crosses the trace arrival threshold.
  const bolt = h.b.projectiles.list.find(p => p.source === h.u);
  assert.equal(bolt.x, 4);
  assert.equal(bolt.speed, 10);
  h.step(5);
  assert.deepEqual(h.hits, []);
  h.step();
  assert.deepEqual([...new Set(h.hits)], [18]);
  h.check();
});

test('other versions, modes and later deployments still check after movement', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_multi_normal' }, {}]) {
    const h = field(opts);
    const { u, b } = h;
    if (!Object.keys(opts).length) {
      b.retreat(u);
      assert.ok(b.redeploy(u));
    }
    const edge = Math.max(...u.rangeKeys.filter(k => Math.floor(k / COLS) === 10).map(k => k % COLS)) + 0.6;
    const e = h.spawn(edge + 0.001, 2, 2);
    h.step();
    assert.ok(e.x < edge);
    assert.equal(u.swing.targets[0], e);
    h.check();
  }
});

test('only default single-target ranged profiles keep the opening selector until the first lock', () => {
  const raw = getVersionData('act3autochess@V3_1_1');
  let count = 0;
  for (const base of ['2_01', '2_09', '3_09', '3_22', '4_09', '6_02', '6_09', '6_10']) {
    for (const grade of ['a', 'b']) {
      const id = base + '_' + grade;
      for (const skill of raw.chess['chess_char_' + id].skills) {
        const h = field({ id, skillIndex: skill.index });
        if (skill.skillType !== 'MANUAL' || base === '3_09') {
          h.step();
          assert.ok(!h.u._openingSearch);
          h.check();
          continue;
        }
        const e = h.spawn(5);
        assert.equal(h.u._openingSearch.deployment, h.u.deploySeq);
        h.step();
        assert.deepEqual(h.checks, [0], id);
        assert.equal(h.u.swing.targets[0], e);
        assert.equal(h.u._openingSearch, null);
        h.check();
        count++;
      }
    }
  }
  assert.equal(count, 28);
});

test('an empty check schedules the next one from the actual attempt, even after missing a deadline', () => {
  const h = field();
  h.step(3);
  assert.deepEqual(h.checks, [0]);
  h.u.atkCd = 2 * h.b.dt;
  h.step(3);
  assert.deepEqual(h.checks, [0, 5]);
  const e = h.spawn();
  h.step(2);
  assert.equal(h.u.swing, null);
  h.step();
  assert.deepEqual(h.checks, [0, 5, 8]);
  assert.equal(h.u.swing.targets[0], e);
  h.check();
});

test('a missed opening search remains due through control and the transition back to idle', () => {
  for (const key of ['stun', 'freeze']) for (const start of [2, 3, 4]) {
    const h = field();
    h.step(start);
    assert.ok(h.b.applyStatus(h.u, key, { duration: h.b.dt / 2 }));
    h.step(2);
    assert.deepEqual(h.checks, start === 4 ? [0, 3] : [0]);
    const retry = start + 2;
    h.step();
    assert.deepEqual(h.checks, start === 4 ? [0, 3, retry] : [0, retry]);
    const e = h.spawn();
    h.step(2);
    assert.equal(h.u.swing, null);
    h.step();
    assert.equal(h.checks.at(-1), retry + 3);
    assert.equal(h.u.swing.targets[0], e);
    h.check();
  }
});

test('each placement has its own first search after 31 Born updates and empty preparation polls', () => {
  // R1 has 64 preparation updates, five ticks between deployments.
  for (const [index, first] of [[0, 0], [1, 2], [2, 1], [6, 0], [7, 2], [8, 7]]) {
    const units = Array.from({ length: index + 1 }, (_, i) => ({
      uid: i === index ? 1 : i + 2, chessId: 'chess_char_3_22_a',
      row: 12 - i % 4, col: 3 + Math.floor(i / 4), dir: 'RIGHT',
    }));
    const h = field({ units, round: 1 });
    h.step(first + 4);
    assert.deepEqual(h.checks, [first, first + 3]);
    h.check();
  }
});

test('only operators with an empty opening range inherit empty preparation polls', () => {
  for (const col of [6, 10]) {
    // The second operator has 74 preparation updates. Empty polls would put
    // its first combat search at t2. A target present at start invalidates that premise.
    const h = field({
      units: [
        { uid: 2, chessId: 'chess_char_1_02_a', row: 9, col: 3 },
        { uid: 1, chessId: 'chess_char_3_22_a', row: 10, col: 4, dir: 'RIGHT' },
      ],
      setup(b) {
        b.on('battleStart', () => b.spawnEnemy('enemy_1046_agent', {
          pos: [10, col], mods: { speedMul: 0, atkMul: 0, hpMul: 100 },
        }));
      },
    });
    assert.equal(h.u._openingBlock.updates, 74);
    if (col === 10) h.spawn();
    h.step();
    if (col === 10) {
      assert.equal(h.u.swing, null);
      h.step(2);
    }
    assert.equal(h.u.swing.at, col === 6 ? 12 : 14);
    h.check();
  }
});

test('a standing target cannot skip Born when no preparation search was possible', () => {
  const units = Array.from({ length: 9 }, (_, i) => ({
    uid: i === 8 ? 1 : i + 2, chessId: 'chess_char_3_22_a',
    row: 12 - i % 4, col: 3 + Math.floor(i / 4), dir: 'RIGHT',
  }));
  const h = field({ units, round: 1, setup(b) {
    b.on('battleStart', () => b.spawnEnemy('enemy_1046_agent', {
      pos: [12, 7], mods: { speedMul: 0, atkMul: 0, hpMul: 100 },
    }));
  } });
  h.step(7);
  assert.equal(h.u.swing, null);
  h.step();
  assert.equal(h.u.swing.at, 19);
  h.check();
});

test('a late initial operator spends 31 updates in Born even when the enemy deployed earlier', () => {
  // The last placement resumes in the coroutine pass on tick 0 or 2.
  for (const [round, count, placed] of [[6, 21, 0], [8, 23, 2]]) {
    const units = Array.from({ length: count - 1 }, (_, i) => ({
      uid: i + 2, chessId: 'chess_char_1_02_a', row: 12 - i % 4, col: 2 + Math.floor(i / 4),
    }));
    units.push({ uid: 1, chessId: 'chess_char_3_22_a', row: 10, col: 8, dir: 'RIGHT' });
    const h = field({ units, round, rect: { r0: 9, r1: 12, c0: 0, c1: 20 } });
    const entering = round === 8;
    const e = h.spawn(entering ? 12 : 10, 2, entering ? 2 : 0);
    if (entering) e.pauseUntil = (placed + 32) * h.b.dt;
    assert.equal(h.u.deployed, false);
    h.step(placed + 1);
    assert.ok(e.deploySeq < h.u.deploySeq);
    h.step(31);
    assert.deepEqual(h.checks, []);
    assert.equal(h.u.swing, null);
    // An older enemy crossing into range during the first eligible update
    // must still be visible to the late operator's post-movement search.
    const edge = Math.max(...h.u.rangeKeys.filter(k => Math.floor(k / COLS) === 10).map(k => k % COLS)) + 0.6;
    if (entering) e.x = edge + 0.001;
    h.step();
    if (entering) assert.ok(e.x < edge);
    assert.equal(h.checks[0], placed + 32);
    assert.equal(h.u.swing.targets[0], e);
    h.check();
  }
});
