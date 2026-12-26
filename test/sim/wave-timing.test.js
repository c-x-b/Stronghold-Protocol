import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../../server/sim/Battle.js';
import { buildBattleSpec, createBattleFromSpec } from '../../server/sim/spec.js';
import { COLS } from '../../server/sim/constants.js';
import { chessRec, enemyRec, flatStage, flatRoutes } from '../helpers/battleHarness.js';

const current = 'act3autochess@V3_1_1';
const modeId = 'mode_multi_abyss';
const waveId = 'regular';
const slot = (time, extra) => ({ time, routeIndex: 0, count: 1, interval: 0, ...extra });
const run = (time, actionIndex, extra) => ({ time, actionIndex, enemyKey: 'enemy_walker', ...extra });
function field(template, spawns, opts = {}, version = current) {
  const data = {
    config: { version: { id: version } },
    chess: { guard: chessRec({ id: 'guard', stats: { atk: 1, blockCnt: 1 } }) },
    enemies: {
      enemy_walker: enemyRec({ key: 'enemy_walker', hp: 5000, speed: 1 }),
      enemy_10043_sailor: enemyRec({ key: 'enemy_10043_sailor', hp: 5000, speed: 1, atk: 20 }),
    },
    waves: { [waveId]: { spawns: template, usedBy: [{ modeId, round: 1 }] } },
  };
  return new Battle({ modeId, round: 1, waveId, stage: flatStage(), data, spawns, content: 'none', ...opts });
}
function ticks(b) {
  assert.equal(b.errorCount, 0);
  return b._pending.map((p) => Math.round(p.time * 30));
}

test('a negative first preview sets the origin of the whole wave, even for another route', () => {
  const b = field([slot(2, { autoPreviewRoute: true }), slot(1, { routeIndex: 1 })],
    [run(2, 0), run(1, 1, { routeIndex: 1 })]);
  assert.deepEqual(ticks(b), [77, 108]);
  assert.equal(b.total, 2);
  assert.deepEqual(b._pending.map((p) => p.seq), [2, 1]);
});

test('regular waves round each wait separately, including ties, sub-tick intervals and no previews', () => {
  const b = field([slot(0), slot(0), slot(0.001), slot(3, { count: 3, interval: 3.75 })], [
    run(0, 0), run(0, 1), run(0.001, 2), run(3, 3, { count: 3, interval: 3.75 }),
  ]);
  assert.deepEqual(ticks(b), [15, 16, 18, 109, 223, 337]);
  assert.equal(b.total, 6);
});

test('own and bounty runs share one interval but each preview only once per original action', () => {
  const template = [slot(6, { count: 5, interval: 2, autoPreviewRoute: true })];
  const spawns = [run(6, 0), run(10, 0), run(14, 0),
    run(8, 0, { tag: 'bounty' }), run(12, 0, { tag: 'bounty' })];
  const before = structuredClone(spawns);
  const b = field(template, spawns);
  assert.deepEqual(ticks(b), [199, 260, 321, 382, 443]);
  assert.deepEqual(b._pending.map((p) => p.seq), [1, 4, 2, 5, 3]);
  assert.deepEqual(spawns, before);
  assert.equal(b.total, 5);
  const spec = buildBattleSpec({ modeId, round: 1, waveId, spawns });
  assert.deepEqual(ticks(createBattleFromSpec(spec, b.data, { content: 'none' })), ticks(b));
});

test('a preview yields without spawning an enemy or changing the denominator', () => {
  const b = field([slot(3, { autoPreviewRoute: true })], [run(3, 0)]);
  const starts = [];
  b.on('enemySpawn', () => starts.push(b.tickCount));
  b.start();
  for (let i = 0; i < 107; i++) b.step();
  assert.deepEqual(starts, []);
  assert.equal(b.total, 1);
  assert.equal(b.finished, false);
  b.step();
  assert.deepEqual(starts, [107]);
  assert.equal(b.errorCount, 0);
});

test('a custom or incomplete action list keeps all explicit times, including earlier valid entries', () => {
  const template = [slot(2, { autoPreviewRoute: true }), slot(7)];
  for (const last of [run(8, 1), run(7, undefined), run(7, 2), run(7, 1, { routeIndex: 1 })]) {
    const b = field(template, [run(2, 0), last]);
    assert.deepEqual(ticks(b), [60, last.time * 30]);
  }
});

test('a known template in the matching regular field is required', () => {
  const tpl = [slot(2, { autoPreviewRoute: true })], spawns = [run(2, 0)];
  for (const opts of [{ modeId: 'mode_single_abyss' }, { modeId: 'mode_multi_normal' }, { round: 2 },
    { round: 14 }, { kind: 'unite' }, { kind: 'boss' }, { waveId: null }, { waveId: 'other' }]) {
    assert.deepEqual(ticks(field(tpl, spawns, opts)), [60]);
  }
  for (const version of ['act3autochess@V3_1', 'act2autochess', 'act1autochess']) {
    assert.deepEqual(ticks(field(tpl, spawns, {}, version)), [60]);
  }
});

test('equal offsets exchange across the midpoint and still consume separate updates', () => {
  const b = field([slot(1), slot(1), slot(1), slot(1)], [run(1, 0), run(1, 1), run(1, 2), run(1, 3)]);
  assert.deepEqual(ticks(b), [45, 46, 47, 48]);
  assert.deepEqual(b._pending.map((p) => p.seq), [3, 4, 1, 2]);
  assert.equal(b.total, 4);
});

test('a preview is appended after its own spawn before partitioning the whole queue', () => {
  const pair = [run(3, 0), run(3, 1)];
  const a = field([slot(3), slot(3)], pair);
  const b = field([slot(3), slot(3, { autoPreviewRoute: true })], pair);
  assert.deepEqual(a._pending.map((p) => p.seq), [2, 1]);
  assert.deepEqual(b._pending.map((p) => p.seq), [1, 2]);
  assert.deepEqual(ticks(b), [107, 108]);
  assert.equal(b.total, 2);
});

test('a positive wait of exactly half a step rounds to even with a one-step minimum', () => {
  const dt = 143165440 / 0x100000000;
  for (const [steps, tick] of [[0.5, 16], [1.5, 17], [2.5, 17], [3.5, 19]]) {
    const time = dt * steps;
    assert.deepEqual(ticks(field([slot(time)], [run(time, 0)])), [tick]);
  }
});

const sailor = { enemyKey: 'enemy_10043_sailor' };
function through(b, tick) {
  for (let i = b.tickCount; i <= tick; i++) b.step();
  assert.equal(b.errorCount, 0);
}

test('the spawn and its previews both move earlier, with a zero floor on the spawn only', () => {
  const b = field([slot(0.5, { autoPreviewRoute: true }), slot(1)], [run(0.5, 0, sailor), run(1, 1)]);
  // Preview at -3 is the time origin. Creating the enemy at 0 still costs a separate update.
  assert.deepEqual(ticks(b), [107, 138]);
  assert.equal(b.total, 2);
  assert.equal(b._pending[0].bornTicks, 31);
  assert.equal(b._pending[1].bornTicks, 1);
});

test('the first object update enters the birth countdown, the following state first moves one tick after exit', () => {
  for (const [extra, creation, hold] of [[{}, 105, 1], [sailor, 75, 31]]) {
    const b = field([slot(3)], [run(3, 0, extra)], { routes: flatRoutes() });
    through(b, creation - 2);
    assert.equal(b.enemies.length, 0);
    const order = [];
    b.projectiles.add({ from: { x: 0, y: 0 }, to: { x: 0, y: 0 }, onHit: () => order.push('hit') });
    through(b, creation - 1);
    assert.deepEqual(order, []);
    b.on('enemySpawn', () => order.push('created'));
    through(b, creation);
    const e = b.enemies[0];
    assert.deepEqual(order, ['hit', 'created']);
    assert.equal(b.enemiesInKeys([9 * COLS + 10])[0], e);
    assert.equal(e.x, e.spawnX);
    through(b, creation + hold);
    assert.equal(e.x, e.spawnX);
    assert.equal(e.y, e.spawnY);
    through(b, creation + hold + 1);
    assert.ok(e.x < e.spawnX);
  }
});

test('a birth does not suppress targeting, blocking, release on retreat or an early kill', () => {
  const players = [{ playerId: 'p1', seat: 0, side: 'L', colOffset: 0,
    units: [{ uid: 1, chessId: 'guard', kind: 'chess', row: 10, col: 5 }], bonds: {}, playerEffects: [] }];
  const routes = [{ motion: 'WALK', start: [10, 5], end: [10, 2], checkpoints: [] }];
  const b = field([slot(1)], [run(1, 0, sailor)], { routes, players });
  through(b, 16);
  const e = b.enemies[0], u = b.allyUnits[0];
  // Targetable on the update after creation. The first operator has already had
  // 64 preparation updates, so its next contact poll is tick 17, still in BORN.
  assert.ok(e.hp < e.s.maxHp);
  assert.equal(e.blockedBy, null);
  assert.equal(u.blocking.length, 0);
  through(b, 17);
  assert.ok(e.bornUntilTick >= 17);
  assert.equal(e.blockedBy, u);
  assert.equal(e.swing, null);
  assert.equal(e.atkCd, 0);
  assert.equal(u.hp, u.s.maxHp);
  b.retreat(u);
  assert.equal(e.blockedBy, null);
  assert.equal(u.blocking.length, 0);
  through(b, 18);
  assert.equal(e.x, e.spawnX);
  b.kill(e);
  b.step();
  assert.equal(e.alive, false);
  assert.equal(b.killed, 1);
  assert.equal(b.total, 1);
  assert.equal(b.errorCount, 0);
});

test('custom schedules and runtime summons keep their own start even with a delayed prefab', () => {
  const b = field([slot(7)], [run(2, 0, sailor)], { routes: flatRoutes() });
  assert.deepEqual(ticks(b), [60]);
  through(b, 60);
  assert.ok(b.enemies[0].x < b.enemies[0].spawnX);
  const g = field([slot(7)], [run(7, 0, sailor)], { routes: flatRoutes() });
  g.start();
  const e = g.spawnEnemy(sailor.enemyKey);
  through(g, 0);
  assert.ok(e.x < e.spawnX);
});

test('prefab delays use the original action time independently and count down without a half-frame tolerance', () => {
  for (const [enemyKey, duration, count] of [
    ['enemy_2123_dyjsww', 0.1, 4], ['enemy_10027_vtsk', 1.333, 40],
    ['enemy_10042_prtrop_2', 1, 31], ['enemy_9027_acfnca', 2.5, 76],
  ]) {
    const b = field([slot(5)], [run(5, 0, { enemyKey })]);
    assert.deepEqual(ticks(b), [15 + Math.round((5 - duration) * 30)]);
    assert.equal(b._pending[0].bornTicks, count);
  }
});
