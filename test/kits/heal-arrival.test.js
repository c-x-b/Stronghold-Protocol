import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field(id, { version = 'act3autochess@V3_1_1', grade = 'a', skillIndex = 1, distance = 3, ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 11, autoFinish: false, hooks: [], units: [
    { uid: 1, chessId: 'chess_char_' + id + '_' + grade, skillIndex, row: 10, col: 3, dir: 'RIGHT' },
    { uid: 2, chessId: 'chess_char_1_05_a', row: 10, col: 3 + distance },
    { uid: 3, chessId: 'chess_char_1_05_a', row: 9, col: 3 + distance },
  ], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1), a = h.unit(2), other = h.unit(3);
  for (const op of [u, a, other]) {
    op.atkCd = 9999;
    op.skill.opReadyAt = Infinity;
  }
  const heals = [];
  b.on('heal', c => { if (!c.opts?.regen) heals.push([c.target.uid, c.amount]); }, { priority: -100 });
  const shoot = (...targets) => assert.ok(b.forceAttack(u, targets.length ? targets : null));
  const fly = (n = 1) => { for (let i = 0; i < n; i++) b.projectiles.update(b.dt); };
  return { ...h, u, a, other, heals, shoot, fly, shots: b.projectiles,
    check() { assert.equal(b.errorCount, 0); h.invariants(); } };
}

test('Turdus waits for primary arrival to jump, including a full patient and a free hop after herself', () => {
  for (const grade of ['a', 'b']) {
    const { u, a, other, shoot, fly, shots, heals, check } = field('3_03', { grade, distance: 1 });
    a.hp /= 4;
    u.hp /= 2;
    shoot(a);
    assert.deepEqual(shots.list.map(p => [p.target.uid, p.speed]), [[2, 10]]);
    a.hp = a.s.maxHp;
    fly(2);
    assert.deepEqual(heals, []);
    fly();
    assert.deepEqual(heals.map(h => h[0]), [2, 1, 3]);
    assert.equal(heals[1][1], heals[2][1]);
    assert.ok(!a.findBuff('turdus:camou'));
    check();
  }
});

test('Turdus S2 pays up front and launches on frame 18; a later ordinary bolt cannot steal its burst', () => {
  const { u, a, other, shoot, fly, step, shots, heals, check } = field('3_03', { distance: 2 });
  a.hp /= 8;
  const hp = u.hp;
  assert.ok(u.skill.activate('test', { free: true }));
  assert.ok(u.hp < hp);
  step(18);
  assert.equal(shots.list.length, 0);
  step();
  assert.deepEqual(shots.list.map(p => [p.target.uid, p.speed]), [[2, 10]]);
  assert.ok(u.skill.cast);
  assert.deepEqual(heals, []);
  shoot(u);
  fly();
  assert.deepEqual(heals.map(h => h[0]), [1]);
  assert.ok(heals[0][1] > u.s.atk);
  assert.equal(u.findBuff('turdus:camou'), null);
  fly(3);
  assert.equal(a.findBuff('turdus:camou'), null);
  fly();
  assert.deepEqual(heals.map(h => h[0]), [1, 2, 3]);
  for (const patient of [a, other]) {
    assert.ok(patient.findBuff('turdus:camou'));
    assert.ok(patient.findBuff('turdus:hot:' + u.id));
  }
  check();
});

test('Turdus S2 cancels before release and cannot chain from an invalidated patient', () => {
  for (const stop of ['interrupt', 'redeploy', 'noHeal']) {
    const { b, u, a, castHits, step, fly, shots, heals, check } = field('3_03', { distance: 2 });
    a.hp /= 8;
    assert.ok(u.skill.activate('test', { free: true }));
    if (stop === 'interrupt') {
      step(16);
      b.retreat(u);
      step(4);
    } else {
      castHits(u);
      assert.equal(shots.list.length, 1);
      if (stop === 'redeploy') {
        b.retreat(a);
        assert.ok(b.redeploy(a));
      } else b.applyStatus(a, 'noHeal', { duration: 1 });
      fly(10);
    }
    assert.equal(shots.list.length, 0);
    assert.deepEqual(heals, []);
    assert.equal(a.findBuff('turdus:camou'), null);
    check();
  }
});

test('Turdus S1 and earlier modes retain synchronous chains', () => {
  for (const opts of [{ skillIndex: 0 }, { version: 'act3autochess@V3_1' }, { round: 14 }]) {
    const { a, shoot, shots, heals, check } = field('3_03', opts);
    shoot(a);
    assert.equal(shots.list.length, 0);
    assert.deepEqual(heals.map(h => h[0]), [2, 3]);
    check();
  }
});

test('Turdus retains only the stored primary heal after losing the original caster', () => {
  const { u, b, a, castHits, fly, heals, check } = field('3_03', { distance: 2 });
  a.hp /= 8;
  assert.ok(u.skill.activate('test', { free: true }));
  castHits(u);
  const hp = a.hp;
  b.kill(u);
  fly(6);
  assert.ok(a.hp > hp);
  assert.deepEqual(heals.map(h => h[0]), [2]);
  assert.equal(a.findBuff('turdus:camou'), null);
  check();
});
