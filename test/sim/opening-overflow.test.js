import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

const raw = getVersionData('act3autochess@V3_1_1');
const modeId = 'mode_multi_abyss';

// A full-size board with eight operators, two sets of cages, four shields and
// three to five stylers. The final successful placements are the stylers.
function board(n) {
  const operators = [
    ['4_22', 12, 3], ['4_22', 11, 3], ['3_19', 9, 3], ['3_19', 12, 4],
    ['3_21', 11, 4], ['3_21', 10, 4], ['1_02', 9, 4], ['1_03', 12, 5],
  ];
  const units = operators.map(([id, row, col], i) => ({
    uid: i + 1, chessId: 'chess_char_' + id + '_a', row, col,
  }));
  const cage = 'token_10003_cgbird_bird', shield = 'token_10041_cathy_catsld', machine = 'token_10018_robrta_mach';
  const tokens = [
    [5, shield, 10, 3], [1, cage, 11, 5], [1, cage, 10, 5], [1, cage, 9, 5],
    [2, cage, 12, 6], [2, cage, 11, 6], [2, cage, 10, 6], [6, shield, 9, 6],
    [6, shield, 12, 7], [5, shield, 11, 7], [3, machine, 10, 7], [3, machine, 9, 7],
    [3, machine, 12, 8], [4, machine, 11, 8], [4, machine, 10, 8],
  ];
  for (const [ownerUid, tokenId, row, col] of tokens.slice(0, n - operators.length)) {
    units.push({ uid: units.length + 1, kind: 'token', tokenId, ownerUid, row, col });
  }
  return units.reverse();
}

// Synthetic clocks isolate the success count and first update of a late operator.
const clock = chessRec({ id: 'clock', skill: { spType: 'INCREASE_WITH_TIME', spCost: 40, initSp: 0 } });
const data = new DataSource({ config: raw.config, chess: { clock } });
function clocks(n, offset = 0) {
  return Array.from({ length: n }, (_, i) => ({
    uid: offset + i + 1, kind: 'chess', chessId: 'clock', row: 12 - i % 4, col: 3 + Math.floor(i / 4),
  }));
}

function field(round, units, opts = {}) {
  setGameData(raw);
  const h = makeBattle({ data, modeId, round, units, autoFinish: false, hooks: [], ...opts });
  const { b } = h;
  const arrivals = [], updates = new Map();
  let started = false;
  b.on('battleStart', () => { started = true; });
  b.on('spGain', ({ unit, reason }) => {
    if (reason === 'time') updates.set(unit.uid, (updates.get(unit.uid) ?? 0) + 1);
  });
  b.on('deploy', ({ unit, initial }) => arrivals.push([unit.uid, started ? b.tickCount : -1, initial]));
  b.start();
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, arrivals, updates, check };
}

test('a queued board summon remains an initial, free deployment after DP unlock', () => {
  // Round 6: unlock at 79, last placement at 80. Round 8: 85 and 88.
  for (const [round, n, due] of [[6, 21, 0], [8, 23, 2]]) {
    const h = field(round, board(n), { data: new DataSource(raw), stageId: 'act3autochess_m10' });
    const last = h.unit(n);
    assert.equal(h.arrivals.length, n - 1);
    assert.deepEqual(h.arrivals.at(-1), [n - 1, -1, true]);
    assert.equal(h.updates.get(1), round === 6 ? 79 : 85);
    h.step(due);
    assert.equal(last.deployed, false);
    const dp = h.b.players[0].dp;
    h.step();
    assert.deepEqual(h.arrivals.at(-1), [n, due, true]);
    assert.equal(last.deployed, true);
    assert.equal(last.deployedAt, due * h.b.dt);
    assert.ok(h.b.players[0].dp >= dp);
    h.step(5);
    assert.equal(h.arrivals.length, n);
    h.check();
  }
});

test('deployment at the unlock is still in preparation, with no early SP recovery', () => {
  for (const [round, n, gap] of [[1, 17, 4], [5, 20, 4], [9, 23, 4], [13, 21, 5]]) {
    const h = field(round, clocks(n));
    assert.deepEqual(h.arrivals.at(-1), [n, -1, true]);
    assert.equal(h.updates.get(n - 1), gap);
    assert.ok(!h.updates.has(n));
    h.step();
    assert.equal(h.updates.get(n), 1);
    h.check();
  }
});

test('a single late operator first recovers on the update following deployment', () => {
  for (const [round, n, due] of [[1, 23, 1], [2, 24, 1], [7, 22, 1], [10, 24, 0]]) {
    const h = field(round, clocks(n));
    h.step(due);
    assert.equal(h.unit(n).deployed, false);
    h.step();
    assert.deepEqual(h.arrivals.at(-1), [n, due, true]);
    assert.ok(!h.updates.has(n));
    h.step();
    assert.equal(h.updates.get(n), 1);
    h.check();
  }
});

test('two placements beyond preparation keep separate waits and start updating on the next tick', () => {
  // Round 1: unlock at 64. The last three successes fall at 63, 66 and 69.
  const h = field(1, clocks(24));
  assert.equal(h.arrivals.length, 22);
  assert.equal(h.updates.get(22), 1);
  const trace = [];
  const projectiles = h.b.projectiles.update.bind(h.b.projectiles);
  h.b.projectiles.update = dt => {
    projectiles(dt);
    if (h.b.tickCount === 1) trace.push(['projectiles', h.unit(23).deployed]);
  };
  h.b.on('tick', () => { if (h.b.tickCount === 1) trace.push(['tick', h.unit(23).deployed]); });
  h.step(2);
  assert.deepEqual(trace, [['projectiles', false], ['tick', true]]);
  assert.deepEqual(h.arrivals.at(-1), [23, 1, true]);
  assert.ok(!h.updates.has(23));
  assert.equal(h.unit(24).deployed, false);
  h.step(3);
  assert.deepEqual(h.arrivals.at(-1), [24, 4, true]);
  assert.equal(h.updates.get(23), 3);
  assert.ok(!h.updates.has(24));
  h.step();
  assert.equal(h.updates.get(24), 1);
  h.check();
});

test('battle termination before a queued placement prevents its deployment', () => {
  const h = field(8, clocks(23));
  h.b.on('spGain', ({ reason }) => {
    if (reason === 'time' && h.b.tickCount === 2) h.b.forceEnd();
  });
  h.step(3);
  assert.equal(h.b.finished, true);
  assert.equal(h.unit(23).deployed, false);
  assert.equal(h.arrivals.length, 22);
  h.check();
});

test('a failed placement consumes no wait before or after the unlock', () => {
  for (const [round, n, failed, due] of [[8, 23, 2, -1], [1, 24, 23, 1]]) {
    const units = clocks(n);
    units[failed - 1].row = units[failed - 2].row;
    const h = field(round, units);
    assert.equal(h.unit(failed).deployed, false);
    if (due >= 0) {
      h.step(due);
      assert.equal(h.unit(n).deployed, false);
      h.step();
    }
    assert.deepEqual(h.arrivals.at(-1), [n, due, true]);
    assert.equal(h.arrivals.length, n - 1);
    assert.equal(h.updates.get(n) ?? 0, due < 0 ? 1 : 0);
    h.check();
  }
});

test('independent boards keep their own gaps even when the larger board finishes first', () => {
  // Round 8: N=23 waits four ticks, N=24 only three ticks.
  const players = [23, 24].map((n, seat) => ({
    playerId: 'p' + seat, seat, side: 'L', colOffset: 9 * seat, units: clocks(n, 100 * seat), bonds: {},
  }));
  const h = field(8, [], { players, rect: { r0: 9, r1: 12, c0: 0, c1: 20 } });
  assert.equal(h.unit(23).deployed, false);
  assert.equal(h.updates.get(124), 16);
  h.step(3);
  assert.deepEqual(h.arrivals.at(-1), [23, 2, true]);
  assert.equal(h.updates.get(124), 19);
  assert.ok(!h.updates.has(23));
  h.step();
  assert.equal(h.updates.get(23), 1);
  h.check();
});

test('outside the regular field the initial queue still completes in start', () => {
  const old = new DataSource({ ...data.raw, config: { version: { id: 'act3autochess@V3_1' } } });
  for (const opts of [{ data: old }, { modeId: 'mode_multi_normal' }, { round: 14 }]) {
    const h = field(8, clocks(23), opts);
    assert.equal(h.arrivals.length, 23);
    assert.deepEqual(h.arrivals.at(-1), [23, -1, true]);
    assert.equal(h.updates.size, 0);
    h.check();
  }
});
