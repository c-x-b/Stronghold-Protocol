import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { FIXED_STEP } from '../../server/sim/constants.js';
import { scheduleDeathChild } from '../../server/sim/content/enemies/deathSpawnPosition.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

const cases = [
  ['enemy_1195_sfyin', 'enemy_1196_msfyin', 2],
  ['enemy_1195_sfyin_2', 'enemy_1196_msfyin_2', 2],
  ['enemy_1197_sfshu', 'enemy_1198_msfshu', 3],
  ['enemy_1197_sfshu_2', 'enemy_1198_msfshu_2', 3],
  ['enemy_1199_sfjin', 'enemy_1200_msfjin', 1],
  ['enemy_1209_sfden', 'enemy_1210_msfden', 1],
];
const [seal, book, mirror, lamp] = [cases[0], cases[2], cases[4], cases[5]];

function arena({ version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({
    data: new DataSource(data), modeId: 'mode_multi_abyss', round: 5, hooks: [], autoFinish: true, ...opts,
  });
  const { b } = h;
  const births = [];
  b.on('enemySpawn', ({ enemy }) => {
    if (cases.some(([, key]) => key === enemy.defId)) births.push([b.tickCount, enemy.defId]);
  });
  function rolls(...values) {
    b.rng = Object.assign(() => values.shift() ?? 0.5, b.rng);
    return values;
  }
  function check() { h.invariants(); assert.equal(b.errorCount, 0); }
  return { ...h, births, rolls, check };
}

test('each verified template draws once per child at death and waits after the last host is removed', () => {
  for (const [key, child, n] of cases) {
    const { b, step, enemy, births, rolls, check } = arena({
      enemies: [{ key, pos: [10, 6], sourcePlayerId: 'p2', mods: { speedMul: 0, bountyId: 'card', bountyCoins: 3 } }],
    });
    step();
    const values = rolls(...Array(n).fill(0.99999));
    b.kill(enemy(key));
    assert.equal(values.length, 0, key);
    assert.deepEqual(births, []);
    step(20);
    assert.equal(b.finished, false);
    assert.deepEqual(births, []);
    step();
    assert.deepEqual(births, Array(n).fill([21, child]));
    for (const e of b.aliveEnemies()) {
      assert.equal(e.inTotal, false);
      assert.equal(e.ownerId, 'p1');
      assert.equal(e.sourcePlayerId, 'p2');
      assert.deepEqual(e.mods, { speedMul: 0 });
      b.kill(e);
    }
    step();
    assert.equal(b.finished, true);
    assert.deepEqual([b.total, b.killedInTotal], [1, 1]);
    check();
  }
});

test('same-pass deaths draw all waits first, resume by due pass and break ties by registration', () => {
  const { b, spawn, step, rolls, births, check } = arena();
  const a = spawn(book[0]), c = spawn(mirror[0]);
  const wait = n => n * FIXED_STEP / Math.fround(0.7);
  const values = rolls(wait(3.5), 0, wait(2.5), wait(2));
  // A death before start also survives setup. The first pass advances a wait of zero once.
  b.kill(a);
  b.kill(c);
  assert.equal(values.length, 0);
  assert.deepEqual(births, []);
  step(4);
  assert.deepEqual(births, [[0, book[1]], [1, book[1]], [1, mirror[1]], [3, book[1]]]);
  check();
});

test('a death during a resume waits for the next snapshot, even at zero delay', () => {
  const { b, spawn, step, rolls, births, check } = arena();
  b.start();
  const a = spawn(mirror[0]), c = spawn(lamp[0]);
  rolls(0);
  b.on('enemySpawn', ({ enemy }) => {
    if (enemy.defId === mirror[1]) { rolls(0); b.kill(c); }
  });
  b.after(0, () => b.kill(a));
  step();
  assert.deepEqual(births, [[0, mirror[1]]]);
  step();
  assert.deepEqual(births, [[0, mirror[1]], [1, lamp[1]]]);
  check();
});

test('control and silence do not cancel a death summon or change its saved route', () => {
  const { b, spawn, step, rolls, check } = arena();
  b.start();
  const a = spawn(seal[0], { pos: [10, 6], route: {
    motion: 'WALK', start: [10, 6], steps: [{ t: 'wait', s: 5 }, { t: 'move', p: [11, 5] }], end: [9, 2],
  } });
  a.route.waitLeft = 2;
  for (const status of ['silence', 'stun']) b.applyStatus(a, status, { duration: 1 });
  assert.ok(a.s.flags.silence && !a.canAct);
  rolls(0.2, 0.2);
  b.kill(a);
  a.route.legs.length = 0;
  a.x = 9;
  step(4);
  assert.equal(b.aliveEnemies().length, 2);
  for (const e of b.aliveEnemies()) {
    assert.equal(e.route.legs[0].time, 2);
    assert.deepEqual(e.route.legs.slice(1).map(l => [l.r, l.c]), [[11, 5], [9, 2]]);
    assert.ok(Math.abs(e.x - 6) <= 0.5 && Math.abs(e.y - 10) <= 0.5);
  }
  check();
});

test('a leak, removal or averted death never registers a summon', () => {
  const { b, spawn, step, rolls, births, check } = arena();
  b.start();
  const a = spawn(seal[0]), c = spawn(book[0]), d = spawn(mirror[0]);
  const values = rolls(0);
  b.leak(a);
  b._remove(c, 'expired');
  b.on('kill', ({ victim }) => { victim.hp = 1; }, { once: true });
  b.kill(d);
  assert.equal(d.alive, true);
  step(22);
  assert.deepEqual(births, []);
  assert.equal(values.length, 1);
  check();
});

test('one leaked child cannot clear the wave while its sibling is still pending', () => {
  const { b, spawn, step, rolls, births, check } = arena({ round: 13 });
  b.start();
  const a = spawn(seal[0], { inTotal: true });
  rolls(0, 0.2);
  b.kill(a);
  step();
  b.leak(b.aliveEnemies()[0]);
  step(2);
  assert.equal(b.finished, false);
  assert.deepEqual(births, [[0, seal[1]]]);
  step();
  assert.deepEqual(births, [[0, seal[1]], [3, seal[1]]]);
  b.kill(b.aliveEnemies()[0]);
  step();
  assert.equal(b.finished, true);
  assert.deepEqual([b.total, b.killedInTotal, b.leakedInTotal], [1, 1, 0]);
  check();
});

test('a force end during a resume or a timeout discards later summons', () => {
  for (const force of [true, false]) {
    const { b, spawn, step, rolls, births, check } = arena({ timeLimit: 0.1 });
    b.start();
    const a = spawn(seal[0]);
    rolls(0, force ? 0 : 0.99);
    if (force) b.on('enemySpawn', () => b.forceEnd());
    b.kill(a);
    step(25);
    assert.equal(b.finished, true);
    assert.deepEqual(births, [[0, seal[1]]]);
    check();
  }
});

test('other templates, versions, rounds and modes retain immediate spawning', () => {
  for (const [key, n, opts] of [
    ['enemy_1207_sfji', 4, {}], ['enemy_1207_sfji_2', 4, {}], ['enemy_1209_sfden_2', 1, {}],
    [seal[0], 2, { version: 'act3autochess@V3_1' }], [seal[0], 2, { round: 14 }],
    [seal[0], 2, { modeId: 'mode_multi_normal' }], [seal[0], 2, { kind: 'unite' }],
  ]) {
    const { b, spawn, rolls, check } = arena(opts);
    b.start();
    const a = spawn(key);
    const values = rolls(0);
    b.kill(a);
    assert.equal(b.aliveEnemies().length, n, key);
    assert.equal(values.length, 1);
    check();
  }
});

test('the unit roll rounds to float before scaling the delay at the one-pass boundary', () => {
  const { b, spawn, step, rolls, births, check } = arena();
  b.start();
  const a = spawn(mirror[0]);
  rolls(306783080 / 4294967296);
  b.kill(a);
  step();
  assert.deepEqual(births, [[0, mirror[1]]]);
  check();
});

test('each child draws x then y on resume, even when another parent dies on the same step', () => {
  const { b, spawn, step, rolls, check } = arena();
  b.start();
  const a = spawn(seal[0], { pos: [10, 6] });
  const c = spawn(mirror[0], { pos: [10, 5] });
  const wait = n => n * FIXED_STEP / Math.fround(0.7);
  const draws = rolls(wait(3), wait(1), wait(1), 0.75, 0.125, 0.5, 0.75, 0.25, 0.625);
  const seen = [];
  b.on('enemySpawn', ({ enemy }) => seen.push([b.tickCount, enemy.defId, enemy.spawnX, enemy.spawnY]));
  b.kill(a);
  b.kill(c);
  assert.equal(draws.length, 6);
  step();
  assert.deepEqual(seen, [[0, seal[1], 6.25, 9.625], [0, mirror[1], 5, 10.25]]);
  assert.equal(draws.length, 2);
  step(2);
  assert.deepEqual(seen[2], [2, seal[1], 5.75, 10.125]);
  assert.equal(draws.length, 0);
  check();
});

function splitChild(pair, delay) {
  const h = arena();
  h.b.start();
  const host = h.spawn(pair[0], { pos: [10, 6], route: { motion: 'WALK', start: [10, 6], steps: [], end: [10, 2] } });
  h.rolls(...Array(pair[2]).fill(delay * FIXED_STEP / Math.fround(0.7)));
  h.b.kill(host);
  h.step(Math.max(1, delay));
  assert.equal(h.b.aliveEnemies().length, pair[2]);
  return h;
}

test('both scroll children take a targetable BORN update after resumption, even with zero wait', () => {
  for (const pair of cases.slice(2, 4)) for (const delay of [0, 4]) {
    const h = splitChild(pair, delay);
    const [a, e] = h.b.aliveEnemies();
    h.b.dealDamage({ source: null, target: a, amount: 100, type: 'true' });
    assert.equal(a.hp, a.s.maxHp - 1);
    h.b.kill(a);
    h.step();
    assert.equal(e.x, 6);
    h.step();
    assert.ok(e.x < 6);
    assert.equal(a.x, 6);
    h.check();
  }
});

test('scrolls steer independently from rest until a speed change or replan', () => {
  for (const pair of cases.slice(2, 4)) {
    const h = splitChild(pair, 2);
    const [a, e, c] = h.b.aliveEnemies();
    assert.equal(a.inTotal, false);
    assert.notEqual(a._openingMotion, e._openingMotion);
    h.step(2);
    assert.ok(Math.abs(6 - a.x - 0.004) < 1e-6);
    h.b.addBuff(a, { key: 'slow', mods: { moveMul: 0.7 } });
    c.route.pts = null;
    h.step();
    assert.equal(a._openingMotion, null);
    assert.equal(c._openingMotion, null);
    assert.ok(e._openingMotion.speed > 0.12);
    h.check();
  }
});

test('seals, mirrors and lamps can be hit during their first stationary update after either wait', () => {
  for (const pair of [seal, cases[1], mirror, lamp]) for (const delay of [0, 4]) {
    const h = splitChild(pair, delay);
    const [first, second] = h.b.aliveEnemies();
    const hit = target => h.b.dealDamage({ source: null, target, amount: 100, type: 'phys' });
    hit(first);
    assert.equal(first.hp, first.s.maxHp - 1);
    if (second) {
      hit(first);
      if (pair === seal) assert.equal(first.alive, false);
      else { assert.equal(first.hp, 1); hit(first); }
      assert.equal(second.hp, second.s.maxHp);
    }
    const survivor = second ?? first;
    h.step();
    assert.equal(survivor.x, 6);
    h.step();
    assert.ok(survivor.x < 6);
    if (second) assert.equal(first.x, 6);
    h.check();
  }
});

test('a direct seal or a mismatched summon skips the template-specific birth update', () => {
  const { b, spawn, step, rolls, check } = arena();
  b.start();
  const host = spawn(mirror[0], { pos: [10, 6] });
  const route = { motion: 'WALK', start: [10, 6], steps: [], end: [10, 2] };
  rolls(0.5, 0.5);
  scheduleDeathChild(b, host, seal[1], [10, 6], route, 0, 0.5);
  step();
  const child = b.aliveEnemies().find(e => e.defId === seal[1]);
  const direct = spawn(seal[1], { pos: [10, 6], route });
  step();
  for (const e of [direct, child]) {
    assert.ok(e.x < e.spawnX);
    assert.ok(!e._openingMotion);
  }
  check();
});

test('each seal, mirror or lamp starts from rest at its own landing point', () => {
  for (const [key, child, count] of [seal, cases[1], mirror, lamp]) {
    const { b, step, rolls, spawn, check } = arena();
    b.start();
    const route = { motion: 'WALK', start: [10, 6], steps: [], end: [10, 2] };
    const hosts = Array.from({ length: 2 / count }, () => spawn(key, { pos: route.start, route }));
    const draws = rolls(0, 0, 0.25, 0.5, 0.75, 0.5);
    for (const e of hosts) b.kill(e);
    step();
    const [a, c] = b.aliveEnemies();
    assert.equal(draws.length, 0);
    assert.deepEqual([a.defId, c.defId], [child, child]);
    assert.deepEqual([a.x, c.x], [5.75, 6.25]);
    assert.notEqual(a._openingMotion, c._openingMotion);
    step();
    assert.deepEqual([a.x, c.x], [5.75, 6.25]);
    step();
    const first = 8 * (count === 2 ? 0.8 : 0.5) * 0.5 * FIXED_STEP * FIXED_STEP;
    for (const e of [a, c]) assert.ok(Math.abs(e.spawnX - e.x - first) < 1e-6);
    b.addBuff(a, { key: 'slow', mods: { moveMul: 0.7 } });
    step();
    assert.equal(a._openingMotion, null);
    assert.ok(c._openingMotion.speed > first / FIXED_STEP);
    check();
  }
});
