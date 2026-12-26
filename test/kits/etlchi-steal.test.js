import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { effectiveProfile, performAttack } from '../../server/sim/ai.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', potential = 3, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 12, autoFinish: false, hooks: [],
    units: [{ uid: 1, chessId: 'chess_char_5_16_' + grade, skillIndex: 0, potential, row: 10, col: 4, dir: 'RIGHT' }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.atkCd = 999;
  const spawn = (hp = 2000) => h.spawn('enemy_test', { pos: [10, 5], def: enemyRec({ hp, speed: 0, atk: 0 }) });
  const hit = (target, overrides) => b.dealDamage({ source: u, target, type: 'true', amount: 1, isAttack: true, ...overrides });
  return { ...h, spawn, u, hit };
}

test('隐德来希 steals once between output and target application, including absorbed hits', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, spawn, hit } = field({ grade });
    const e = spawn(), hp = u.s.maxHp, seen = [];
    b.addBuff(e, { key: 'absorb', shieldHits: 1 });
    for (const phase of ['damageOutput', 'damageBeforeApply', 'damageApplying']) {
      b.on(phase, () => seen.push([phase, u.s.maxHp - hp, e.s.maxHp]));
    }
    assert.equal(hit(e), 0);
    assert.deepEqual(seen, [['damageOutput', 0, 2000], ['damageBeforeApply', 75, 1925], ['damageApplying', 75, 1925]]);
    assert.ok(e.findBuff('etlchi:dot:' + u.id));
    assert.ok(b.moveRedeploy(u, 11, 4));
    for (let i = 2; i <= 19; i++) {
      hit(e);
      const stolen = Math.min(1350, i * 75);
      assert.deepEqual([u.mem.stolen, u.s.maxHp - hp, e.s.maxHp], [stolen, stolen, 2000 - stolen]);
    }
    assert.equal(b.errorCount, 0);
  }
});

test('non-attack skill damage qualifies, BUFF, loss, elements, candles and devices do not', () => {
  const { b, u, spawn, hit } = field();
  const e = spawn();
  hit(e, { attackType: 'BUFF' });
  b.dealElementDamage({ source: u, target: e, amount: 1, element: 'anger' });
  hit(e, { type: 'elemental' });
  b.loseHp(e, 1, { source: u });
  const candle = spawn(), device = spawn(), pool = spawn();
  candle.mem.candleOwner = u;
  device.kind = 'device';
  pool.bossPool = { hp: 2000, maxHp: 2000, damage() { this.hp--; } };
  hit(candle);
  hit(device);
  hit(pool);
  assert.equal(u.mem.stolen, 0);
  hit(e, { isAttack: false, isSkill: true });
  assert.equal(u.mem.stolen, 75);
  b.retreat(u);
  hit(e);
  assert.equal(e.s.maxHp, 1925);
  assert.ok(b.redeploy(u, { free: true }));
  assert.equal(u.mem.stolen, 0);
  hit(e, { amount: 9999 });
  assert.equal(e.alive, false);
  assert.equal(u.mem.stolen, 75);
  assert.equal(b.errorCount, 0);
});

test('S1 retains two immediate hits and one independent potential-scaled periodic effect', () => {
  for (const grade of ['a', 'b']) for (const [potential, dot] of [[4, 200], [5, 250]]) {
    const { b, u, spawn } = field({ grade, potential });
    const e = spawn(30000);
    assert.ok(u.skill.activate('test', { free: true }));
    performAttack(b, u, effectiveProfile(u), [e]);
    assert.equal(u.mem.stolen, 150);
    const effect = e.findBuff('etlchi:dot:' + u.id);
    assert.deepEqual([effect.interval, effect.duration], [1, 5]);
    const hp = e.hp;
    effect.onTick({ unit: e });
    assert.deepEqual([hp - e.hp, u.mem.stolen], [dot, 150]);
    assert.equal(b.errorCount, 0);
  }
});

test('prior versions and other boards retain attack-only post-damage steal', () => {
  for (const opts of [{ modeId: 'mode_multi_normal' }, { round: 14 }, { version: 'act3autochess@V3_1' }]) {
    const { b, u, hit, spawn } = field(opts);
    const e = spawn();
    hit(e, { isAttack: false });
    assert.equal(u.mem.stolen, 0);
    b.on('damageApplying', () => assert.equal(u.mem.stolen, 0));
    hit(e);
    assert.equal(u.mem.stolen, 75);
    assert.equal(b.errorCount, 0);
  }
});

test('small targets still contribute a full steal without dropping below one max HP', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, spawn, hit } = field({ grade });
    const hp = u.s.maxHp, key = 'etlchi:steal:' + u.id;
    for (let i = 1; i <= 19; i++) {
      const e = spawn(50);
      b.addBuff(e, { key: 'guard', shieldHits: 1 });
      hit(e);
      assert.deepEqual([e.s.maxHp, e.hp], i <= 18 ? [1, 1] : [50, 50]);
      if (i % 2) b.kill(e);
      else b.leak(e);
      assert.equal(e.findBuff(key), null);
      assert.equal(u.s.maxHp - hp, Math.min(i * 75, 1350));
    }
    assert.equal(b.errorCount, 0);
  }
  const { u, hit, spawn } = field({ round: 14 });
  hit(spawn(50));
  assert.equal(u.mem.stolen, 49);
});
