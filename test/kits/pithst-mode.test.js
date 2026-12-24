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
  for (const d of [1.5, 2.5]) {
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
  b.projectiles.add({ from: u, to: { x: u.x + 1.5, y: u.y }, speed: 30, onHit: () => sk.end('interrupted') });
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
  assert.equal(u.atkCd, 1);
  step(899);
  assert.equal(sk.active, true);
  step();
  assert.equal(sk.active, false);
  assert.equal(u.s.aspd, base);
});
