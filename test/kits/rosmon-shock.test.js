import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';
import { effectiveProfile, performAttack } from '../../server/sim/ai.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', mode = 0, version = 'act3autochess@V3_1_1', skillIndex = Math.max(0, mode - 1), ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 12, autoFinish: false, hooks: [],
    units: [{ uid: 1, chessId: 'chess_char_5_15_' + grade, skillIndex, row: 10, col: 4, dir: 'RIGHT' }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.skill.opReadyAt = Infinity;
  u.skill.setSpTotal(0);
  const spawn = (x = 7, hp = 20000) => h.spawn('enemy_test', { pos: [10, x], def: enemyRec({ hp, speed: 0, atk: 0 }) });
  const attacks = [], hits = [];
  b.on('attack', c => { if (c.attacker === u) attacks.push(b.tickCount); });
  b.on('damaged', ({ source, target, dmg }) => {
    if (source === u) hits.push([b.tickCount, target.id, dmg.tags?.includes('aftershock') ? 'shock' : dmg.type]);
  });
  if (mode) assert.ok(u.skill.activate('test', { free: true }));
  return { ...h, spawn, u, attacks, hits };
}

test('near and far Rosmontis projectiles arrive on the first effective update for normal and S1', () => {
  for (const grade of ['a', 'b']) for (const mode of [0, 1]) for (const x of [5, 9]) {
    const { b, u, spawn, attacks, hits } = field({ grade, mode });
    const e = spawn(x);
    performAttack(b, u, effectiveProfile(u), [e]);
    assert.equal(b.projectiles.list.length, 1);
    assert.deepEqual(hits, []);
    b.tickCount++;
    b.projectiles.update(1 / 30);
    assert.equal(b.projectiles.list.length, 0);
    assert.deepEqual(hits.map(x => x[2]), mode ? ['phys', 'arts'] : ['phys']);
    assert.equal(attacks.length, 1);
    assert.equal(b.errorCount, 0);
  }
});

test('a released shot survives retreat; a cancelled wind-up never creates one', () => {
  for (const early of [true, false]) {
    const { b, u, spawn, attacks, hits, step, runUntil } = field();
    spawn();
    if (early) { step(); assert.ok(u.swing); }
    else assert.ok(runUntil(() => attacks.length > 0, 1));
    assert.deepEqual(hits, []);
    b.retreat(u);
    step();
    assert.equal(hits.length, early ? 0 : 1);
    assert.equal(b.errorCount, 0);
  }
});

test('other boards and active S2/S3 retain their old projectile path', () => {
  for (const opts of [{ modeId: 'mode_multi_normal' }, { round: 14 }, { version: 'act3autochess@V3_1' }, { mode: 2 }, { mode: 3 }]) {
    const { b, u, spawn, hits } = field(opts);
    const e = spawn(7);
    if (opts.mode === 3) { e.blockedBy = u; u.blocking.push(e); }
    performAttack(b, u, effectiveProfile(u), [e]);
    const [shot] = b.projectiles.list;
    if (opts.mode !== 2) { assert.equal(shot, undefined); assert.ok(hits.length); continue; }
    assert.equal(shot.life, 1.2);
    b.tickCount++;
    b.projectiles.update(1 / 30);
    assert.deepEqual(hits, []);
    assert.equal(b.errorCount, 0);
  }
});

test('activating S2 cannot change a normal projectile already released', () => {
  const { b, u, spawn, hits } = field({ skillIndex: 1 });
  const e = spawn(7);
  spawn(8); // outside the ordinary splash but inside S2
  performAttack(b, u, effectiveProfile(u), [e]);
  assert.ok(u.skill.activate('test', { free: true }));
    b.tickCount++;
  b.projectiles.update(1 / 30);
  assert.deepEqual(hits.map(x => x[1]), [e.id]);
  assert.equal(b.errorCount, 0);
});

function release(opts, scale = 1, hp = 20000) {
  const h = field(opts);
  const { u, spawn, runUntil, attacks } = h;
  u.base.bat = 2.1 * scale;
  u.base.aspd = 100;
  u.markDirty();
  assert.ok(Math.abs(u.s.intervalExact - 2.1 * scale) < 1e-6);
  const e = spawn(7, hp);
  assert.ok(runUntil(() => attacks.length > 0, 1));
  return { ...h, e };
}

test('one aftershock starts its scaled wait at release for both normal and S1', () => {
  for (const grade of ['a', 'b']) for (const mode of [0, 1]) for (const [scale, gap] of [[1, 5], [0.5, 2]]) {
    const { b, u, e, hits, attacks, step } = release({ grade, mode }, scale);
    const [start] = attacks;
    const main = [[start + 1, e.id, 'phys']];
    if (mode) main.push([start + 1, e.id, 'arts']);
    step(gap - 1);
    assert.deepEqual(hits, main);
    assert.equal(b.projectiles.list.length, 0);
    step();
    assert.equal(b.projectiles.list.length, 1);
    assert.ok(b.projectiles.list[0].life === b.dt);
    const hp = e.hp;
    step();
    assert.equal(hp - e.hp, u.s.atk * 0.5);
    step(10);
    assert.deepEqual(hits, [...main, [start + gap + 1, e.id, 'shock']]);
    assert.equal(attacks.length, 1);
    assert.equal(b.errorCount, 0);
  }
});

test('the shock searches the release position afresh after movement or a lethal main hit', () => {
  for (const lethal of [true, false]) {
    const { b, e, hits, spawn, step } = release({}, 1, lethal ? 1 : 20000);
    if (!lethal) e.x = 10;
    step();
    assert.equal(e.alive, !lethal);
    assert.deepEqual(hits.map(x => x[1]), [e.id]);
    const edge = spawn(), outside = spawn(), air = spawn();
    edge.x = 7.9;
    outside.x = 7.9001;
    air.motion = 'FLY';
    step(10);
    assert.deepEqual(hits.slice(1).map(x => x.slice(1)), [[edge.id, 'shock']]);
    assert.equal(b.errorCount, 0);
  }
});

test('interruptions cancel only unreleased shocks, including a switch to S2', () => {
  for (const action of ['retreat', 'stun', 'switch', 'after']) {
    const { b, u, hits, step } = release({ skillIndex: 1 });
    step(action === 'after' ? 5 : 4);
    if (action === 'switch') assert.ok(u.skill.activate('test', { free: true }));
    else if (action === 'stun') b.applyStatus(u, 'stun', { duration: 1 });
    else b.retreat(u);
    step(12);
    assert.deepEqual(hits.map(x => x[2]), action === 'after' ? ['phys', 'shock'] : ['phys']);
    assert.equal(b.errorCount, 0);
  }
});

test('an interrupted main projectile does not own the shock, legacy shots still wait from impact', () => {
  const { b, hits, step, e } = release();
  b.on('projectileStep', c => { if (c.projectile.target === e) c.cancel = true; });
  step(12);
  assert.deepEqual(hits.map(x => x[2]), ['shock']);
  const old = release({ round: 14 });
  old.step(20);
  assert.deepEqual(old.hits.map(x => x[2]), ['phys', 'shock']);
  assert.equal(old.hits[1][0] - old.hits[0][0], 5);
  assert.equal(b.errorCount + old.b.errorCount, 0);
});
