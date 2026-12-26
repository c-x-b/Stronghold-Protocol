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

test('S1 launches up to three scatter arrows from impact, with no extra attack or SP', () => {
  const { u, spawn, shoot, fly, shots, hits, attacks, check } = field('3_16');
  const main = spawn(2), same = spawn(2), near = spawn(2.5), far = spawn(3.2);
  spawn(3.4);
  assert.ok(u.skill.activate('test', { free: true }));
  shoot(main);
  const sp = u.skill.sp;
  const parent = shots.list[0];
  fly(6);
  assert.deepEqual(hits.map(h => h.target.id), [main.id]);
  assert.deepEqual(shots.list.map(p => p.target.id), [same.id, near.id, far.id]);
  for (const shot of shots.list) {
    assert.deepEqual([shot.x, shot.y, shot.speed, shot.age], [parent.x, parent.y, 6, 0]);
  }
  fly();
  assert.equal(hits[1].target.id, same.id);
  fly(4);
  assert.equal(hits.length, 3);
  fly();
  assert.equal(hits[3].target.id, far.id);
  assert.equal(u.skill.sp, sp);
  assert.deepEqual(attacks, [true]);
  check();
});

test('a scatter arrow checks scope distance on its own impact, and never finds another life', () => {
  for (const [x, scale] of [[6, 1], [6.25, 1.3]]) {
    const { b, u, spawn, shoot, fly, shots, hits, check } = field('3_16', { items: ['chess_item_3_02_e_a'] });
    const main = spawn(2), other = spawn(x === 6 ? 3.25 : 3), lost = spawn(3.1), replaced = spawn(3.2);
    assert.ok(u.skill.activate('test', { free: true }));
    shoot(main);
    fly(6);
    assert.equal(shots.list.length, 3);
    other.x = x;
    b.kill(lost);
    replaced.deploySeq++;
    fly(8);
    assert.deepEqual(hits.map(h => h.target.id), [main.id, other.id]);
    assert.ok(Math.abs(hits[1].amount - u.s.atk * 1.35 * scale) < 1e-6);
    assert.ok(hits[1].dmg.tags.includes('archetScatter'));
    check();
  }
});

test('outside the verified mode Archetto scatter retains immediate damage', () => {
  const { u, spawn, shoot, fly, shots, hits, check } = field('3_16', { round: 14 });
  const main = spawn(2);
  spawn(3.2);
  assert.ok(u.skill.activate('test', { free: true }));
  shoot(main);
  fly(7);
  assert.equal(hits.length, 2);
  assert.equal(shots.list.length, 0);
  check();
});

test('scatter inherits the projectile impact even if the damage callback moves the victim', () => {
  const { b, u, spawn, shoot, fly, shots, check } = field('3_16');
  const main = spawn(2), other = spawn(3.2);
  b.on('damaged', ({ target }) => { if (target === main) target.x = 4; });
  assert.ok(u.skill.activate('test', { free: true }));
  shoot(main);
  const parent = shots.list[0];
  fly(6);
  assert.equal(main.x, 4);
  assert.equal(shots.list.length, 1);
  assert.equal(shots.list[0].target.id, other.id);
  assert.equal(shots.list[0].x, parent.x);
  assert.ok(Math.abs(parent.x - 5) < 1e-5);
  check();
});
