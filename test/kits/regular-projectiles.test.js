import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { effectiveProfile, performAttack } from '../../server/sim/ai.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field(id, { grade = 'a', skillIndex = 0, version = 'act3autochess@V3_1_1', items = [], ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const h = makeBattle({
    data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, autoFinish: false, hooks: [],
    units: [{ uid: 1, row: 10, col: 3, chessId: 'chess_char_' + id + '_' + grade, skillIndex, items }], ...opts,
  });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  const spawn = (distance = 3.05) => h.spawn('enemy_1046_agent',
    { pos: [10, 3 + distance], mods: { hpMul: 1000, speedMul: 0, defMul: 0 } });
  const hits = [], attacks = [];
  b.on('damaged', ({ source, target, amount, dmg }) => { if (source === u) hits.push({ target, amount, dmg }); });
  b.on('attack', ({ attacker, isSkill }) => { if (attacker === u) attacks.push(isSkill); });
  const shoot = (...targets) => performAttack(b, u, effectiveProfile(u), targets);
  const fly = (n = 1) => { for (let i = 0; i < n; i++) { b.tickCount++; b.projectiles.update(b.dt); } };
  return { ...h, u, spawn, hits, attacks, shoot, fly, shots: b.projectiles,
    check() { assert.equal(b.errorCount, 0); h.invariants(); } };
}

test('Lappland snapshots each ranged shot and keeps the lord melee rule during S2', () => {
  for (const grade of ['a', 'b']) {
    const { u, spawn, hits, shoot, shots, fly, check } = field('1_18', { grade, skillIndex: 1 });
    const e = spawn(), stale = spawn();
    shoot(e);
    assert.ok(u.skill.activate('test', { free: true }));
    shoot(e, stale);
    u.skill.stop();
    stale.deploySeq++;
    assert.deepEqual(shots.list.map(p => p.speed), [10, 6, 6]);
    fly(8);
    assert.equal(hits.length, 0);
    fly();
    const normal = hits.length;
    assert.ok(normal > 0);
    fly(6);
    assert.ok(hits.length > normal);
    assert.ok(hits.every(h => h.target === e));
    check();
  }
  const { u, spawn, shoot, shots } = field('1_18', { skillIndex: 1 });
  const blocked = spawn();
  blocked.blockedBy = u;
  shoot(blocked);
  assert.ok(u.skill.activate('test', { free: true }));
  shoot(spawn(0), spawn());
  assert.deepEqual(shots.list.map(p => p.speed), [10, 6, 6]);
  const other = field('1_18');
  other.shoot(other.spawn());
  assert.equal(other.shots.list[0].speed, 10);
});

test('Jessica detaching S2 on the strike step cancels only the pending S2 attack', () => {
  for (const grade of ['a', 'b']) for (const round of [11, 14]) for (const early of [true, false]) {
    const { b, u, shots, spawn, hits, attacks, check } = field('4_14', { grade, round, skillIndex: 1 });
    assert.ok(u.skill.activate('test', { free: true }));
    for (let i = 0; i < 10; i++) b.step();
    spawn(2);
    b.step();
    assert.equal(u.swing.at, b.tickCount);
    u.skill.timeLeft = 0.01 + (early ? 0 : b.dt);
    b.step();
    const fired = early ? 0 : 1;
    assert.equal(attacks.length, fired);
    assert.equal(shots.list.length, fired);
    if (fired) assert.equal(shots.list[0].speed, 10);
    for (let i = 0; i < 7; i++) b.step();
    assert.equal(hits.length, fired);
    check();
  }
});

test('Frostleaf normal and S1 ranged shots apply each hit, module and slow only on arrival', () => {
  for (const grade of ['a', 'b']) for (const skill of [false, true]) {
    const { u, spawn, hits, attacks, shoot, shots, fly, check } = field('1_13', { grade });
    const e = spawn();
    if (skill) assert.ok(u.skill.activate('test', { free: true }));
    shoot(e);
    assert.deepEqual(attacks, [skill]);
    assert.equal(shots.list[0].speed, 10);
    fly(8);
    assert.equal(hits.length, 0);
    assert.ok(!e.findBuff('slow'));
    fly();
    assert.equal(hits.filter(h => h.dmg.isAttack).length, 1);
    assert.equal(hits.filter(h => h.dmg.tags.includes('frostl:module')).length, grade === 'a' ? 0 : 1);
    assert.equal(!!e.findBuff('slow'), skill);
    check();
  }
});

test('Frostleaf ranged S1 attaches its slow once before physical damage, including lethal hits', () => {
  for (const [grade, value, duration, scale] of [['a', 0.28, 2, 1.2], ['b', 0.35, 2.5, 1.35]]) {
    const { b, u, spawn, shoot, fly, check } = field('1_13', { grade });
    const e = spawn(), log = [];
    e.hp = 1;
    b.on('statusApplied', c => { if (c.status === 'slow') log.push([c.value, c.duration]); });
    b.on('hit', c => { if (c.dmg.isAttack) log.push([c.target.hasBuff('slow'), c.dmg.type, c.dmg.amount]); });
    assert.ok(u.skill.activate('test', { free: true }));
    shoot(e);
    fly(8);
    assert.deepEqual(log, []);
    fly();
    assert.equal(log.length, 2);
    assert.deepEqual(log[0], [value, duration]);
    assert.deepEqual(log[1].slice(0, 2), [true, 'phys']);
    assert.ok(Math.abs(log[1][2] - u.s.atk * scale * (u.profile.rangedScale ?? 0.8)) < 1e-5);
    assert.ok(!e.alive);
    check();
  }
});

test('Frostleaf S1 keeps damage on slow rejection and cannot hit a replacement life', () => {
  for (const mode of ['reject', 'lost', 'replaced']) {
    const { b, u, spawn, hits, shoot, fly, check } = field('1_13');
    const e = spawn();
    b.on('beforeStatus', c => { if (c.status === 'slow' && mode === 'reject') c.cancel = true; });
    b.on('statusApplied', c => { if (c.status === 'slow' && mode === 'replaced') e.deploySeq++; });
    assert.ok(u.skill.activate('test', { free: true }));
    shoot(e);
    if (mode === 'lost') e.deploySeq++;
    fly(10);
    assert.equal(e.hasBuff('slow'), mode === 'replaced');
    assert.equal(hits.length, mode === 'reject' ? 1 : 0);
    check();
  }
});

test('two Frostleaf S1 shots refresh the same slow without rechecking melee range on arrival', () => {
  const { b, u, unit, spawn, shoot, fly, check } = field('1_13', {
    units: [1, 2].map(uid => ({ uid, row: 9 + uid, col: 3, chessId: 'chess_char_1_13_a', skillIndex: 0 })),
  });
  const e = spawn(), second = unit(2), log = [];
  b.on('statusApplied', c => { if (c.status === 'slow') log.push(c.entered); });
  b.on('hit', c => { if (c.dmg.isAttack) log.push(c.target.hasBuff('slow')); });
  assert.ok(u.skill.activate('test', { free: true }));
  shoot(e);
  assert.ok(second.skill.activate('test', { free: true }));
  performAttack(b, second, effectiveProfile(second), [e]);
  e.x = u.x;
  fly(10);
  assert.deepEqual(log, [true, true, false, true]);
  assert.equal(e.buffs.filter(x => x.key === 'slow').length, 1);
  check();
});

test('Frostleaf S1 keeps the post-hit slow for melee and earlier boards', () => {
  for (const opts of [{}, { version: 'act3autochess@V3_1' }, { round: 14 }]) {
    const { b, u, spawn, shoot, fly, check } = field('1_13', opts);
    const e = spawn(Object.keys(opts).length ? 3 : 1), log = [];
    b.on('statusApplied', c => { if (c.status === 'slow') log.push('slow'); });
    b.on('hit', c => { if (c.dmg.isAttack) log.push('hit'); });
    assert.ok(u.skill.activate('test', { free: true }));
    shoot(e);
    fly(10);
    assert.deepEqual(log, ['hit', 'slow']);
    check();
  }
});

test('Frostleaf retains the original branch at close range, against her block or outside regular boards', () => {
  for (const opts of [{}, { round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const { u, spawn, shots, shoot } = field('1_13', opts);
    const held = spawn();
    held.blockedBy = u;
    shoot(held);
    held.blockedBy = null;
    shoot(spawn(1));
    if (Object.keys(opts).length) shoot(spawn());
    assert.ok(shots.list.every(p => p.speed === 10 && !p.regularTrace));
  }
});

test('Greyy Alter checks one or two separate ground splashes on a single stop after arrival', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, shoot, spawn, step, hits, check } = field('2_14', { grade, skillIndex: 1 });
    u.atkCd = 9999;
    const center = spawn(), fly = spawn(3.3), near = spawn(3.6);
    fly.motion = 'FLY';
    shoot(center);
    step(10);
    assert.equal(hits.length, 0);
    step();
    assert.deepEqual(hits.map(h => h.target.id), [center.id, near.id]);
    step(3);
    assert.equal(hits.length, 2);
    const late = spawn(3.7);
    near.x += 1;
    center.hp = 1;
    step();
    assert.equal(center.alive, false);
    assert.deepEqual(hits.slice(2).map(h => h.target.id), grade === 'a' ? [center.id, late.id] : [center.id, late.id, late.id]);
    for (const h of hits.slice(2)) {
      assert.ok(h.dmg.tags.includes('aftershock'));
      assert.equal(h.dmg.amount, u.s.atk * 0.5);
    }
    late.x += 2;
    const n = hits.length;
    step(17);
    assert.equal(hits.length, n);
    assert.equal(b.errorCount, 0);
    check();
  }
});

test('Greyy Alter outside regular rounds still has two staggered aftershocks', () => {
  const { u, shoot, spawn, step, hits, check } = field('2_14', { round: 14, grade: 'b' });
  u.atkCd = 9999;
  shoot(spawn());
  step(14);
  assert.equal(hits.length, 1);
  step(3);
  assert.equal(hits.length, 2);
  step(9);
  assert.equal(hits.length, 3);
  check();
});

test('Greyy Alter S2 checks motion on every pulse before damage or a slow roll', () => {
  for (const round of [11, 14]) {
    const { b, u, spawn, castHits, hits, step, check } = field('2_14', { round, skillIndex: 1 });
    u.atkCd = 9999;
    const ground = spawn(2), air = spawn(2.25);
    air.motion = 'FLY';
    b._buildEnemyIndex();
    let rolls = 0;
    b.rng.chance = () => { rolls++; return false; };
    assert.ok(u.skill.activate('test', { free: true }));
    castHits(u);
    const ids = () => hits.filter(h => h.dmg.tags.includes('greyy2:ball')).map(h => h.target.id);
    assert.deepEqual(ids(), round === 11 ? [ground.id] : [ground.id, air.id]);
    assert.equal(rolls, ids().length);
    if (round === 11) {
      b.kill(ground);
      step(45);
      assert.deepEqual(ids(), [ground.id]);
      assert.equal(rolls, 1);
      air.motion = 'WALK';
      step(45);
      assert.deepEqual(ids(), [ground.id, air.id]);
      assert.equal(rolls, 2);
    }
    check();
  }
});

test('Haruka only launches the normal arts bolt for a real target and retains it during S2', () => {
  for (const grade of ['a', 'b']) {
    const { u, b, shoot, spawn, shots, fly, hits, runUntil, check } = field('6_11', { grade, skillIndex: 1 });
    u.skill.opReadyAt = Infinity;
    assert.ok(runUntil(() => u.findBuff('haruka:bubble'), 2));
    assert.equal(shots.list.length, 0);
    const e = spawn();
    shoot(e);
    assert.equal(shots.list[0].speed, 10);
    fly(4);
    u.skill.opReadyAt = 0;
    assert.ok(u.skill.activate('test', { free: true }));
    fly(4);
    assert.equal(hits.length, 0);
    fly();
    assert.equal(hits.length, 1);
    assert.equal(hits[0].dmg.type, 'arts');
    assert.equal(b.errorCount, 0);
    check();
  }
});

test('Leto checks lord distance per target on ordinary and S2 releases', () => {
  for (const grade of ['a', 'b']) for (const active of [false, true]) {
    const { spawn, shoot, shots, hits, fly, check, u } = field('1_16', { grade, skillIndex: 1 });
    const far = spawn(), near = spawn(1), blocked = spawn();
    blocked.blockedBy = u;
    if (active) assert.ok(u.skill.activate('test', { free: true }));
    shoot(far, near, blocked);
    blocked.blockedBy = null;
    assert.deepEqual(shots.list.map(p => p.speed), [10, 10, 10]);
    fly(8);
    assert.deepEqual(hits.map(x => x.target.id), [near.id]);
    fly();
    assert.equal(hits[1].target, far);
    fly();
    assert.equal(hits[2].target, blocked);
    check();
  }
  const { spawn, shoot, shots } = field('1_16', { round: 14 });
  shoot(spawn());
  assert.equal(shots.list[0].speed, 10);
});

test('Volcano locks its list at windup, without adding newcomers or replacement lives', () => {
  for (const count of [2, 7]) {
    const { u, b, spawn, shots, step, runUntil, check } = field('4_02', { skillIndex: 2 });
    // The shipped Skill_Loop has no hit event. Supply a windup to exercise
    // the gap separately without inventing a release frame in the kit.
    u.def = { ...u.def, skillAnims: { 2: { dur: 1.2, hit: 0.4, shot: 6 } } };
    const enemies = Array.from({ length: count }, () => spawn(2));
    assert.ok(u.skill.activate('test', { free: true }));
    let draws = 0;
    b.rng.shuffle = list => { draws++; return list.reverse(); };
    assert.ok(runUntil(() => u.swing?.prof.drawAtWindup, 2));
    const chosen = u.swing.targets.slice();
    assert.equal(chosen.length, Math.min(count, 4));
    assert.equal(draws, count > 4 ? 1 : 0);
    const late = spawn(1);
    b.addBuff(late, { key: 'priority', mods: { taunt: 5 } });
    if (count > 4) {
      assert.ok(!chosen.includes(enemies[0]));
      chosen.shift().deploySeq++;
    }
    step(u.swing.at - b.tickCount + 1);
    const bolts = shots.list.filter(p => p.source === u);
    assert.deepEqual(bolts.map(p => p.target.id), chosen.map(t => t.id));
    assert.ok(bolts.every(p => p.speed === 6));
    assert.equal(draws, count > 4 ? 1 : 0);
    check();
  }
});

test('ordinary attacks and boss rounds do not draw Volcano targets at windup', () => {
  for (const round of [11, 14]) {
    const { u, spawn, runUntil, check } = field('4_02', { skillIndex: 2, round });
    spawn(2);
    if (round === 14) {
      u.def = { ...u.def, skillAnims: { 2: { dur: 1.2, hit: 0.4, shot: 6 } } };
      assert.ok(u.skill.activate('test', { free: true }));
    }
    assert.ok(runUntil(() => u.swing, 2));
    assert.equal(u.swing.prof.drawAtWindup, undefined);
    check();
  }
});

test('real Volcano without a hit event selects once before dispatching beforeAttack', () => {
  const { u, b, spawn, runUntil, check } = field('4_02', { skillIndex: 2 });
  for (let i = 0; i < 7; i++) spawn(2);
  assert.ok(u.skill.activate('test', { free: true }));
  let draws = 0, seen;
  b.rng.shuffle = list => { draws++; return list.reverse(); };
  b.on('beforeAttack', c => {
    if (c.attacker === u) seen = [draws, c.targets.length, new Set(c.targets).size];
  }, { priority: 500 });
  assert.ok(runUntil(() => seen, 1));
  assert.deepEqual(seen, [1, 4, 4]);
  assert.equal(draws, 2); // The native clock already began the next swing on the end frame.
  assert.ok(u.swing && u.swing.at > b.tickCount);
  check();
});
