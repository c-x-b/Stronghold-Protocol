import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ version = 'act3autochess@V3_1_1', ready = true, skillIndex = 1, chessId = 'chess_char_3_12_b', ...opts } = {}) {
  const d = getVersionData(version);
  setGameData(d);
  const h = makeBattle({ data: new DataSource(d), modeId: 'mode_multi_abyss', round: 4, autoFinish: false,
    units: [{ uid: 1, chessId, skillIndex, row: 10, col: 4, dir: 'RIGHT' }],
    bonds: { raidShip: { active: true, count: 2, tier: 1, layers: 1 } }, ...opts });
  const { b } = h;
  const jumps = [];
  b.on('death', ({ unit, reason }) => { if (reason === 'raid') jumps.push([b.tickCount, unit.uid]); });
  b.start();
  const u = h.unit(1);
  const charge = (op) => {
    op.skill.opReadyAt = Infinity;
    if (ready) op.skill.setSpTotal(op.skill.spCost);
  };
  charge(u);
  const enemy = () => h.spawn('enemy_1046_agent', { pos: [11, 8], mods: { speedMul: 0, hpMul: 100 } });
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, u, enemy, jumps, charge, check };
}

test('two opening holders first check on their own pulses after preparation', () => {
  const { unit, u, enemy, step, jumps, charge, check } = field({
    units: [11, 10].map((row, i) => ({ uid: i + 1, chessId: 'chess_char_3_12_b', skillIndex: 1, row, col: 4 })),
  });
  const other = unit(2);
  charge(other);
  enemy();
  assert.deepEqual([u._openingBlock.updates, other._openingBlock.updates], [73, 68]);
  step();
  assert.deepEqual(jumps, []);
  step();
  assert.deepEqual(jumps, [[1, 1]]);
  step(4);
  assert.deepEqual(jumps, [[1, 1]]);
  step();
  assert.deepEqual(jumps, [[1, 1], [6, 2]]);
  check();
});

test('an empty or controlled check waits for the next half-second pulse', () => {
  for (const blocked of [false, true]) {
    const { b, u, enemy, step, jumps, check } = field();
    if (blocked) {
      enemy();
      b.applyStatus(u, 'stun', { duration: 0.2 });
    }
    step(2);
    if (!blocked) enemy();
    step(14);
    assert.deepEqual(jumps, []);
    step();
    assert.deepEqual(jumps, [[16, 1]]);
    assert.ok(u.skill.ready);
    check();
  }
});

test('the first check waits two seconds on a new life, a move keeps the original clock', () => {
  for (const move of [true, false]) {
    const { b, u, step, charge, jumps, enemy, check } = field();
    step();
    if (move) assert.ok(b.moveRedeploy(u, 10, 3));
    else {
      b.retreat(u);
      assert.ok(b.redeploy(u, { free: true }));
      charge(u);
    }
    enemy();
    if (!move) step(59);
    assert.deepEqual(jumps, []);
    step();
    assert.deepEqual(jumps, [[move ? 1 : 60, 1]]);
    check();
  }
});

test('the idle marker survives update 300, then a half-second pulse first sees it absent on update 316', () => {
  const { u, step, jumps, enemy, check } = field({ ready: false });
  enemy();
  assert.equal(u._openingBlock.updates, 73);
  step(315 - 73);
  assert.deepEqual(jumps, []);
  step();
  assert.deepEqual(jumps, [[242, 1]]);
  check();
});

test('PASSIVE uses a personal check, the AUTO branch and other rulesets retain their own checks', () => {
  for (const [opts, tick] of [[{ chessId: 'chess_char_3_18_a', skillIndex: 0 }, 1],
    [{ skillIndex: 0 }, 8], [{ round: 14 }, 8], [{ modeId: 'mode_multi_normal' }, 8],
    [{ version: 'act3autochess@V3_1' }, 8]]) {
    const { enemy, step, jumps, check } = field(opts);
    enemy();
    step(9);
    assert.deepEqual(jumps, [[tick, 1]]);
    check();
  }
});

test('a jump in the buff pass does not consume the new deployment’s first buff update', () => {
  const { b, u, enemy, step, jumps, check } = field();
  const updates = [];
  b.on('deploy', ({ unit }) => {
    if (unit === u) b.addBuff(u, { key: 'oneStep', duration: 0.03, onTick() { updates.push(b.tickCount); } });
  });
  enemy();
  step(2);
  assert.deepEqual(jumps, [[1, 1]]);
  assert.ok(u.findBuff('oneStep'));
  assert.deepEqual(updates, []);
  step();
  assert.deepEqual(updates, [2]);
  assert.ok(!u.findBuff('oneStep'));
  check();
});

test('a strike refreshes the idle marker without restarting the personal check timer', () => {
  const { b, u, step, jumps, enemy, check } = field({ ready: false });
  const e = enemy();
  step(2);
  assert.ok(b.forceAttack(u, [e]));
  step(301);
  assert.deepEqual(jumps, []);
  step(14);
  assert.deepEqual(jumps, []);
  step();
  assert.deepEqual(jumps, [[317, 1]]);
  check();
});

test('a target already present in preparation cannot cause an early jump', () => {
  const { b, step, jumps, check } = field({ chessId: 'chess_char_3_18_a', skillIndex: 0, setup(battle) {
    battle.on('deploy', ({ initial, unit }) => {
      if (initial && unit.kind === 'op') battle.spawnEnemy('enemy_1046_agent', { pos: [11, 8], mods: { speedMul: 0 } });
    });
  } });
  assert.equal(b.enemies.length, 1);
  assert.deepEqual(jumps, []);
  step();
  assert.deepEqual(jumps, []);
  step();
  assert.deepEqual(jumps, [[1, 1]]);
  check();
});

test('regular Raid rounds the point to a single-precision even tile and checks it first', () => {
  for (const [x, expected] of [[6.5, 6], [6.50000001, 6], [6.500001, 7], [7.499999, 7], [7.5, 8]]) {
    const { u, step, check, spawn } = field();
    spawn('enemy_1046_agent', { pos: [11, x], mods: { speedMul: 0 } });
    u.rangeGrid = [[0, 1]];
    step(17);
    assert.deepEqual([u.tileR, u.tileC], [11, expected], String(x));
    check();
  }
});

test('regular Raid only tries the reverse facing neighbour when the root tile is occupied', () => {
  for (const [dir, r, c] of [['RIGHT', 11, 6], ['LEFT', 11, 8], ['UP', 10, 7], ['DOWN', 12, 7]]) {
    const { b, u, step, check, spawn } = field();
    u.dir = dir;
    u.rangeGrid = [[0, 0]];
    assert.ok(b.spawnDevice('box', 11, 7, { hp: 100000 }));
    spawn('enemy_1046_agent', { pos: [11, 7], mods: { speedMul: 0 } });
    step(17);
    assert.deepEqual([u.tileR, u.tileC], [r, c], dir);
    check();
  }
});

test('a failed pair of tiles never expands sideways and retries after the obstruction leaves', () => {
  const { b, u, step, check, spawn, jumps } = field();
  u.rangeGrid = [[0, 0], [0, 1], [1, 0], [-1, 0]];
  const box = b.spawnDevice('box', 11, 6);
  assert.ok(box && b.spawnDevice('box', 11, 7, { hp: 100000 }));
  spawn('enemy_1046_agent', { pos: [11, 7], mods: { speedMul: 0 } });
  step(17);
  assert.deepEqual(jumps, []);
  b.kill(box);
  step(15);
  assert.deepEqual([u.tileR, u.tileC], [11, 6]);
  check();
});

test('regular Raid ranks taunt ahead of remaining route distance', () => {
  const { b, u, step, check, spawn, enemy } = field();
  b.remainingDistance = (e) => e.x;
  spawn('enemy_1046_agent', { pos: [11, 7], mods: { speedMul: 0 } });
  b.addBuff(enemy(), { key: 'priority', mods: { taunt: 1 } });
  step(2);
  assert.deepEqual([u.tileR, u.tileC], [11, 8]);
  check();
});

test('regular Raid tries a ninth candidate and includes only the first 128', () => {
  for (const index of [9, 128, 129]) {
    const { b, step, check, spawn, jumps, enemy } = field();
    b.remainingDistance = (e) => e.x;
    for (const col of [6, 7]) assert.ok(b.spawnDevice('box', 11, col, { hp: 100000 }));
    for (let i = 1; i < index; i++) spawn('enemy_1046_agent', { pos: [11, 7], mods: { speedMul: 0 } });
    enemy();
    step(2);
    assert.equal(jumps.length, index <= 128 ? 1 : 0, String(index));
    check();
  }
});
