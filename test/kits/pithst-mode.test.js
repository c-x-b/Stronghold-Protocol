import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { FIXED_STEP } from '../../server/sim/constants.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { enemyRec, makeBattle } from '../helpers/battleHarness.js';

const data = loadData(fileURLToPath(new URL('../../data/versions/act3autochess-v3_1_1', import.meta.url)), { log: { warn() {} } });
after(() => { setGameData(null); resetData(); });

function board(opts = {}) {
  setGameData(data);
  const h = makeBattle({
    data: new DataSource(data), seed: 1, autoFinish: false, modeId: 'mode_multi_abyss', round: 2,
    units: [{ uid: 1, chessId: 'chess_char_3_22_a', row: 10, col: 4 }], ...opts,
  });
  h.b.start();
  const u = h.unit(1), sk = u.skill;
  assert.equal(sk.id, 'skchr_pithst_1');
  const cast = () => {
    sk.gainSp(sk.spCost, 'test');
    assert.equal(sk.activate('test'), true);
    assert.equal(sk.spTotal, 0);
  };
  return { ...h, u, sk, cast, base: u.s.aspd };
}

test('Pith S1 spends the charge first, then switches both ASPD and targeting after the next projectile pass', () => {
  const { b, step, u, sk, cast, base, invariants } = board();
  u.atkCd = 1;
  const impacts = [];
  for (const d of [0.5, 1.5]) {
    b.projectiles.add({ from: u, to: { x: u.x + d, y: u.y }, speed: 30,
      onHit: () => impacts.push([b.tickCount, u.s.aspd, sk.targetingOverride()?.maxTargets]) });
  }
  cast();
  assert.equal(u.s.aspd, base);
  assert.equal(sk.targetingOverride(), null);
  step();
  assert.ok(u.atkCd > 0);
  assert.equal(u.s.aspd, base);
  step();
  assert.equal(sk.timeLeft, sk.duration);
  assert.equal(u.atkCd, 0);
  assert.equal(u.s.aspd, base + sk.bb.attack_speed);
  assert.equal(sk.targetingOverride().maxTargets, 2);
  step();
  assert.deepEqual(impacts, [[1, base, undefined], [2, base + sk.bb.attack_speed, 2]]);
  assert.deepEqual(b.errors, []);
  invariants();
});

test('Pith S1 keeps both effects through update 900 and expires on update 901 after attachment', () => {
  for (const chessId of ['chess_char_3_22_a', 'chess_char_3_22_b']) {
    const { b, step, u, sk, base, invariants } = board({
      units: [{ uid: 1, chessId, row: 10, col: 4 }],
      defs: { enemies: { enemy_test: enemyRec({ hp: 1e7, speed: 0 }) } },
      enemies: [{ key: 'enemy_test', pos: [10, 5] }],
    });
    const ends = [];
    b.on('skillEnd', ({ reason }) => ends.push([b.tickCount, reason]));
    sk.gainSp(sk.spCost, 'test');
    step(21);
    assert.equal(sk.active, false);
    step(); // N: manual operation
    assert.equal(sk.active, true);
    assert.equal(sk.spTotal, 0);
    assert.equal(u.s.aspd, base);
    step(); // N + 1: attach
    assert.equal(sk.timeLeft, 30);
    assert.equal(u.s.aspd, base + sk.bb.attack_speed);
    step(); // N + 2: first decrement
    assert.equal(sk.timeLeft, 30 - FIXED_STEP);
    step(899); // N + 901: 900 decrements leave a positive Q32 remainder
    assert.equal(sk.timeLeft * 0x100000000, 122880);
    assert.equal(sk.targetingOverride().maxTargets, 2);
    assert.equal(u.s.aspd, base + sk.bb.attack_speed);
    assert.deepEqual(ends, []);
    step();
    assert.deepEqual(ends, [[21 + 902, 'duration']]);
    assert.equal(sk.active, false);
    assert.equal(sk.timeLeft, 0);
    assert.equal(sk.targetingOverride(), null);
    assert.equal(u.s.aspd, base);
    assert.deepEqual(b.errors, []);
    invariants();
  }
});

test('both modes replace unfinished swings, including expiration and a repeated cast', () => {
  const { b, step, u, sk, cast, base } = board();
  for (let i = 0; i < 2; i++) {
    const swing = { at: b.tickCount + 12, seq: u.deploySeq, targets: [] };
    u.atkCd = 1;
    u.swing = swing;
    cast();
    step();
    assert.equal(u.swing, swing);
    step();
    assert.equal(u.swing, null);
    assert.equal(u.atkCd, 0);
    assert.equal(sk.targetingOverride().maxTargets, 2);
    u.swing = swing;
    u.atkCd = 1;
    sk.timeLeft = FIXED_STEP;
    step();
    assert.equal(u.swing, null);
    assert.equal(u.atkCd, 0);
    assert.equal(u.s.aspd, base);
    assert.equal(sk.targetingOverride(), null);
  }
  assert.deepEqual(b.errors, []);
});

test('a single positive Q32 unit keeps the mode until interrupted or withdrawn', () => {
  for (const retreat of [false, true]) {
    const { b, step, u, sk, cast, base } = board();
    cast();
    step(2);
    sk.timeLeft = FIXED_STEP + 1 / 0x100000000;
    step();
    assert.equal(sk.timeLeft, 1 / 0x100000000);
    assert.equal(u.s.aspd, base + sk.bb.attack_speed);
    if (retreat) {
      b.retreat(u);
      b.redeploy(u);
    } else sk.end('interrupted');
    assert.equal(sk.active, false);
    assert.equal(u.s.aspd, base);
    cast();
    step(2);
    assert.equal(sk.timeLeft, 30);
    assert.equal(u.s.aspd, base + sk.bb.attack_speed);
    assert.deepEqual(b.errors, []);
  }
});

test('interruption just before attachment leaves the old attack in recovery, with no delayed buff', () => {
  const { b, step, u, sk, cast, base } = board();
  u.atkCd = 1;
  cast();
  b.projectiles.add({ from: u, to: { x: u.x + 0.5, y: u.y }, speed: 30, onHit: () => sk.end('interrupted') });
  step(3);
  assert.ok(u.atkCd > 0);
  assert.equal(sk.active, false);
  assert.equal(u.s.aspd, base);
  assert.equal(sk.targetingOverride(), null);
  assert.deepEqual(b.errors, []);
});

test('neither retreat nor death lets the old deployment switch the new attack on the same tick', () => {
  for (const die of [false, true]) {
    const { b, step, u, sk, cast, base } = board();
    cast();
    step();
    if (die) b.kill(u);
    else b.retreat(u);
    b.redeploy(u);
    assert.ok(u.alive && u.deployed);
    cast();
    step();
    assert.equal(u.s.aspd, base);
    assert.equal(sk.targetingOverride(), null);
    step();
    assert.equal(sk.targetingOverride().maxTargets, 2);
    assert.deepEqual(b.errors, []);
  }
});

test('outside the regular multiplayer clock Pith keeps immediate effects and the original duration', () => {
  const { sk, cast, u, base, step } = board({ round: 14 });
  u.atkCd = 1;
  cast();
  assert.equal(u.s.aspd, base + sk.bb.attack_speed);
  assert.equal(sk.targetingOverride().maxTargets, 2);
  assert.ok(Math.abs(u.atkCd - base / u.s.aspd) < 1e-12);
  step(899);
  assert.equal(sk.active, true);
  step();
  assert.equal(sk.active, false);
  assert.equal(u.s.aspd, base);
});

// Stop immediately before the real swing releases. Inline enemy defs leave the version data intact.
function aimed({ skill = false, col = 4, ...opts } = {}) {
  const h = board(opts), { b, u, step } = h;
  if (skill) { h.cast(); step(2); }
  const targets = Array.from({ length: skill ? 2 : 1 }, () =>
    h.spawn('enemy_test', { pos: [u.y, col], def: enemyRec({ hp: 1e7, speed: 0 }) }));
  step();
  assert.ok(u.swing?.wind > 0);
  const at = u.swing.at;
  step(at - b.tickCount);
  assert.equal(u.stats.attacks, 0);
  const moves = [];
  b.on('projectileStep', ({ projectile: p }) => { if (p.source === u) moves.push([b.tickCount, p.age]); });
  return { ...h, targets, at, moves };
}

test('point-blank bolts launch and account for attack SP now, but first move and hit next tick', () => {
  for (const [round, chessId] of [[1, 'chess_char_3_22_a'], [13, 'chess_char_3_22_b']]) {
    for (const skill of [false, true]) {
      const { b, u, sk, step, targets, at, moves, invariants } = aimed({
        round, skill, units: [{ uid: 1, chessId, row: 10, col: 4 }],
      });
      const sp = skill ? 0 : sk.spTotal + 1;
      const attacks = [];
      b.on('attack', (c) => { if (c.attacker === u) attacks.push([b.tickCount, c.targets.length]); });
      step();
      assert.deepEqual(attacks, [[at, targets.length]]);
      assert.equal(sk.spTotal, sp);
      assert.deepEqual(b.projectiles.list.map(p => [p.visual, p.age, p.x, p.y]), targets.map(() => ['bolt', 0, u.x, u.y]));
      assert.deepEqual(moves, []);
      assert.ok(targets.every(t => t.hp === t.s.maxHp));
      step();
      assert.deepEqual(moves, targets.map(() => [at + 1, b.dt]));
      assert.ok(targets.every(t => t.hp < t.s.maxHp));
      assert.equal(b.projectiles.list.length, 0);
      assert.equal(sk.spTotal, sp);
      assert.deepEqual(b.errors, []);
      invariants();
    }
  }
});

test('bolts in flight keep their targets and speed through either mode switch', () => {
  for (const skill of [false, true]) {
    const { b, u, sk, step, targets, at, moves, cast } = aimed({ skill, col: 6 });
    if (skill) sk.timeLeft = 2 * FIXED_STEP; // expiry just after release
    step();
    const shots = b.projectiles.list.slice();
    assert.equal(shots.length, targets.length);
    if (!skill) cast();
    step(2);
    assert.equal(!!sk.targetingOverride(), !skill);
    assert.deepEqual(moves.slice(0, shots.length), shots.map(() => [at + 1, b.dt]));
    assert.ok(shots.every(p => p.speed === 10 && p.x - u.x === 0.6666660308837891));
    step(3); // still outside the arrival radius after five updates
    assert.ok(targets.every(t => t.hp === t.s.maxHp));
    step();
    assert.ok(targets.every(t => t.hp < t.s.maxHp));
    assert.equal(b.projectiles.list.length, 0);
    assert.deepEqual(b.errors, []);
  }
});

test('a released bolt survives its shooter dying or retreating before the first movement', () => {
  for (const die of [false, true]) {
    const { b, step, u, targets: [target], at, moves } = aimed();
    step();
    if (die) b.kill(u);
    else b.retreat(u);
    assert.ok(!u.deployed);
    step();
    assert.deepEqual(moves, [[at + 1, b.dt]]);
    assert.ok(target.hp < target.s.maxHp);
    assert.deepEqual(b.errors, []);
  }
});

test('a target lost on the release tick fizzles before the first flight hook', () => {
  for (const die of [false, true]) {
    const { b, step, u, sk, targets: [target], moves } = aimed();
    const sp = sk.spTotal;
    b.on('attack', ({ attacker }) => {
      if (attacker !== u) return;
      if (die) b.kill(target);
      else target.deploySeq++; // same object, new deployment
    });
    step();
    assert.equal(b.projectiles.list.length, 1);
    assert.equal(sk.spTotal, sp + 1);
    step();
    assert.deepEqual(moves, []);
    assert.equal(b.projectiles.list.length, 0);
    if (!die) assert.equal(target.hp, target.s.maxHp);
    assert.deepEqual(b.errors, []);
  }
});

test('forced and independent bolts also wait until the next update', () => {
  const { b, u, step, targets: [target], moves } = aimed({ col: 6 });
  const custom = b.addProjectile({ from: u, source: u, target, visual: 'bolt', speed: 1 });
  assert.equal(b.forceAttack(u, [target]), true);
  step();
  assert.deepEqual(moves, []);
  assert.equal(custom.age, 0);
  assert.deepEqual(b.projectiles.list.map(p => p.age), [0, 0, 0]);
  step();
  assert.deepEqual(b.projectiles.list.map(p => p.age), [b.dt, b.dt, b.dt]);
  assert.deepEqual(b.errors, []);
});

test('an older homing bolt advances on the release tick of the next swing', () => {
  const { b, u, step, cast } = aimed({ col: 6 });
  step();
  const [old] = b.projectiles.list;
  old.speed = 1; // keep it in flight until the next release
  cast();
  step(3);
  step(u.swing.at - b.tickCount);
  const age = old.age;
  step();
  assert.deepEqual(b.projectiles.list.map(p => p.age), [age + b.dt, 0]);
  assert.deepEqual(b.errors, []);
});

test('an instantaneous attack still hits directly with no flight hook', () => {
  const { b, u, step, targets: [target], moves } = aimed();
  u.swing.clip = { ...u.swing.clip, shot: 0 };
  step();
  assert.ok(target.hp < target.s.maxHp);
  assert.equal(b.projectiles.list.length, 0);
  assert.deepEqual(moves, []);
  assert.deepEqual(b.errors, []);
});

test('other boards also start flight one tick after launch', () => {
  const previous = new DataSource({ ...data, config: { ...data.config, version: { id: 'act3autochess@V3_1' } } });
  for (const opts of [{ round: 14 }, { modeId: 'mode_single_15' }, { kind: 'boss' }, { data: previous }]) {
    const { b, step, targets: [target], at, moves } = aimed(opts);
    step();
    assert.deepEqual(moves, []);
    step();
    assert.deepEqual(moves, [[at + 1, b.dt]]);
    assert.ok(target.hp < target.s.maxHp);
    assert.deepEqual(b.errors, []);
  }
});

test('another regular-board operator bolt also launches in coroutine resume and hits on the next tick', () => {
  const { b, u, unit, spawn, step } = board({ units: [
    { uid: 1, chessId: 'chess_char_3_22_a', row: 10, col: 4 },
    { uid: 2, chessId: 'chess_char_3_09_a', row: 10, col: 5 },
  ] });
  u.atkCd = 10;
  const other = unit(2);
  const target = spawn('enemy_test', { pos: [10, 5], def: enemyRec({ speed: 0 }) });
  step();
  assert.equal(other.swing.prof.projectile, 'bolt');
  step(other.swing.at - b.tickCount + 1);
  assert.equal(target.hp, target.s.maxHp);
  assert.equal(b.projectiles.list.length, 1);
  assert.equal(b.projectiles.list[0].age, 0);
  step();
  assert.ok(target.hp < target.s.maxHp);
  assert.deepEqual(b.errors, []);
});

test('Pith checks the remaining 0.1 tiles after a fixed movement step in both modes', () => {
  // Adjacent float32 target positions on either side of the reach boundary from x = 4.
  for (const skill of [false, true]) for (const [col, first] of [[4.433332920074463, true], [4.433333396911621, false]]) {
    const { b, step, targets } = aimed({ skill, col });
    step();
    const shots = b.projectiles.list.slice();
    assert.deepEqual(shots.map(p => [p.speed, p.x, p.age]), targets.map(() => [10, 4, 0]));
    step();
    assert.ok(shots.every(p => p.x === 4.3333330154418945));
    assert.ok(targets.every(t => (t.hp < t.s.maxHp) === first));
    assert.equal(b.projectiles.list.length, first ? 0 : targets.length);
    step();
    assert.ok(targets.every(t => t.hp < t.s.maxHp));
    assert.equal(b.projectiles.list.length, 0);
    assert.deepEqual(b.errors, []);
  }
});

test('Pith follows a moving target through the final reach check', () => {
  const { b, step, targets: [t] } = aimed({ col: 5 });
  step();
  const [p] = b.projectiles.list;
  assert.equal(p.age, 0);
  step();
  t.x = 5.4;
  step(2);
  assert.equal(t.hp, t.s.maxHp);
  assert.equal(p.tx, t.x);
  step();
  assert.ok(t.hp < t.s.maxHp);
  assert.equal(b.projectiles.list.length, 0);
  assert.equal(b.errorCount, 0);
});
