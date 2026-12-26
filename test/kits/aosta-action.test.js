import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', skillIndex = 0, potential = 4, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 11, autoFinish: false, hooks: [],
    units: [{ uid: 1, chessId: 'chess_char_2_08_' + grade, skillIndex, potential, row: 10, col: 4, dir: 'RIGHT' }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.skill.opReadyAt = Infinity;
  const spawn = (x = 6) => h.spawn('enemy_test', { pos: [10, x], def: enemyRec({ hp: 20000, speed: 0, atk: 0 }) });
  const hits = [], attacks = [];
  b.on('attack', c => { if (c.attacker === u) attacks.push(b.tickCount); });
  b.on('damaged', c => { if (c.source === u) hits.push({ ...c, tick: b.tickCount }); });
  return { ...h, u, hits, attacks, spawn };
}

test('Aosta resolves the cone on the attack event, retaining ranged targeting and front scaling', () => {
  for (const grade of ['a', 'b']) for (const active of [true, false]) {
    const { b, u, hits, attacks, spawn, runUntil } = field({ grade });
    const near = spawn(5), far = spawn(6);
    if (active) assert.ok(u.skill.activate('test', { free: true }));
    assert.ok(runUntil(() => attacks.length, 1));
    assert.equal(u.profile.attack, 'ranged');
    assert.equal(b.projectiles.list.length, 0);
    assert.deepEqual(hits.map(c => c.tick), [attacks[0], attacks[0]]);
    assert.equal(hits.find(c => c.target === near).amount, u.s.atk * (grade === 'a' ? 1.5 : 1.6));
    assert.equal(hits.find(c => c.target === far).amount, u.s.atk);
    if (active) {
      u.skill.end('test');
      assert.equal(u.profile.projectile, 'none');
    }
    assert.equal(b.errorCount, 0);
  }
});

test('an interrupted or replaced shooter leaves no projectile and a dead enemy takes no main hit', () => {
  for (const reason of ['stun', 'replace', 'death']) {
    const { b, u, hits, attacks, spawn, step } = field();
    const e = spawn(), survivor = spawn(5);
    step();
    const remaining = u.swing.at;
    if (reason === 'stun') b.applyStatus(u, 'stun', { duration: 1 });
    if (reason === 'replace') { b.retreat(u); assert.ok(b.redeploy(u)); }
    if (reason === 'death') b.kill(e);
    step(remaining);
    assert.equal(attacks.length, reason === 'death' ? 1 : 0);
    assert.deepEqual(hits.map(c => c.target.id), reason === 'death' ? [survivor.id] : []);
    assert.equal(b.projectiles.list.length, 0);
    assert.equal(b.errorCount, 0);
  }
});

test('legacy waves and the separate S2 action retain native direct releases', () => {
  for (const opts of [{ modeId: 'mode_multi_normal' }, { round: 14 }, { version: 'act3autochess@V3_1' }, { skillIndex: 1 }]) {
    const { b, u, hits, attacks, spawn, runUntil } = field(opts);
    if (opts.skillIndex) assert.ok(u.skill.activate('test', { free: true }));
    spawn();
    assert.ok(runUntil(() => attacks.length, 1));
    assert.equal(b.projectiles.list.length, 0);
    assert.ok(hits.length > 0);
    assert.equal(b.errorCount, 0);
  }
});

test('an enemy moving into a block during wind-up is still struck', () => {
  const { b, u, spawn, attacks, hits, step, runUntil } = field();
  const e = spawn();
  step();
  e.x = u.x;
  assert.ok(b._checkBlock(e));
  assert.ok(runUntil(() => attacks.length, 1));
  assert.equal(hits.length, 1);
  assert.equal(hits[0].target, e);
  assert.equal(b.projectiles.list.length, 0);
});

function bleedField(opts) {
  const h = field(opts);
  const { b, u, spawn } = h;
  u.atkCd = 999;
  u.base.atk = 1000;
  u.markDirty();
  const e = spawn(), ticks = [];
  const hit = () => b.dealDamage({ source: u, target: e, amount: 1, type: 'true', isAttack: true });
  b.on('damaged', c => {
    if (c.dmg.tags?.includes('aosta:bleed')) ticks.push(c);
  });
  hit();
  return { ...h, e, ticks, hit };
}

test('the bleed uses attack at attachment and re-snapshots on a valid refresh', () => {
  for (const [grade, potential, scale] of [['a', 4, 0.12], ['a', 5, 0.14], ['b', 4, 0.18], ['b', 5, 0.2]]) {
    const { b, u, e, ticks, step, hit } = bleedField({ grade, potential });
    assert.ok(u.skill.activate('test', { free: true }));
    const buffed = grade === 'a' ? 1270 : 1340;
    assert.equal(u.s.atk, buffed);
    step(29);
    assert.equal(ticks.length, 0);
    step();
    assert.equal(ticks[0].amount, 1000 * scale);
    assert.equal(ticks[0].dmg.attackType, 'BUFF');
    assert.equal(ticks[0].source, null);
    assert.equal(ticks[0].credit, u);
    hit();
    u.skill.end('test');
    step(30);
    assert.ok(Math.abs(ticks[1].amount - buffed * scale) < 1e-6);
    assert.equal(e.findBuff('aosta:bleed:' + u.id).duration, 3);
    assert.equal(b.errorCount, 0);
  }
});

test('a blocked pulse is skipped and release keeps the cached attack, even after a source replacement', () => {
  const { b, u, e, ticks, step } = bleedField();
  step(29);
  e.x = u.x;
  assert.ok(b._checkBlock(e));
  step();
  assert.equal(ticks.length, 0);
  b.releaseBlocked(u);
  e.x = 6;
  b.retreat(u);
  assert.ok(b.redeploy(u, { free: true }));
  u.atkCd = 999;
  b.addBuff(u, { key: 'new-life', mods: { atkPct: 0.6 } });
  step(30);
  assert.equal(ticks[0].amount, 120);
  b.kill(e);
  step(31);
  assert.equal(ticks.length, 1);
  assert.equal(b.errorCount, 0);
});

test('older boards still sample live attack for the bleed', () => {
  const { u, ticks, step } = bleedField({ round: 14 });
  assert.ok(u.skill.activate('test', { free: true }));
  step(30);
  assert.equal(ticks[0].source, u);
  assert.ok(Math.abs(ticks[0].amount - 152.4) < 1e-6);
});
