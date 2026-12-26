import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(resetData);
const key = 'enemy_1050_lslime';
function field({ version = 'act3autochess@V3_1_1', distance = 1.9, custom, ...opts } = {}) {
  const raw = getVersionData(version);
  const wall = chessRec({ id: 'wall', skill: { spType: 'INCREASE_WHEN_TAKEN_DAMAGE', spCost: 10, initSp: 0, duration: 2, trigger: { rule: 'TAKE_DAMAGE' } }, stats: { blockCnt: 3, atk: 0, def: 0, maxHp: 100000 } });
  const h = makeBattle({
    data: { ...raw, chess: { wall } }, content: 'generic', extraContent: [enemies],
    units: [{ uid: 1, chessId: 'wall', row: 10, col: 6 }],
    modeId: 'mode_multi_abyss', round: 6, autoFinish: false, ...opts,
  });
  const { b } = h;
  b.start();
  const pos = [10, 6 + distance];
  const e = h.spawn(key, { pos, ...(custom ? { def: { ...raw.enemies[key] } } : {}), route: { start: pos, end: pos, steps: [{ t: 'wait', s: 999 }] } });
  const u = h.unit(1), hits = [];
  b.on('damaged', c => { if (c.target === u) hits.push(c); });
  const hit = () => b.dealDamage({ source: e, target: u, amount: 1, type: 'arts', isAttack: true });
  return { ...h, e, u, hits, hit };
}

test('repeated attacks extend the burn without resetting the next tick or stacking it', () => {
  const { b, u, step, hit, hits, e } = field();
  e.atkCd = 999;
  hit();
  const burn = u.findBuff('ab:burnDot');
  step(9);
  assert.equal(hits.length, 1);
  hit();
  assert.equal(u.findBuff('ab:burnDot'), burn);
  assert.equal(burn.timeLeft, 10);
  step();
  assert.equal(hits.length, 3);
  assert.equal(hits.at(-1).amount, 20);
  b.removeBuff(u, 'ab:burnDot');
  step(10);
  assert.equal(hits.length, 3);
  hit();
  assert.notEqual(u.findBuff('ab:burnDot'), burn);
  step(9);
  assert.equal(hits.length, 4);
});

test('custom records retain the replacement burn', () => {
  const { u, hit, step } = field({ custom: true });
  hit();
  const burn = u.findBuff('ab:burnDot');
  step(9);
  hit();
  assert.notEqual(u.findBuff('ab:burnDot'), burn);
});

test('a flying ally does not consume one of four attack slots and can be selected on landing', () => {
  const tiles = [[10, 6], [10, 7], [9, 8], [10, 9], [11, 8]];
  const { e, b, runUntil, unit } = field({
    units: tiles.map(([row, col], i) => ({ uid: i + 1, chessId: 'wall', row, col })),
  });
  const shots = [];
  b.on('attack', c => { if (c.attacker === e) shots.push(c.targets.map(t => t.uid).sort()); });
  unit(5).motion = 'FLY';
  assert.ok(runUntil(() => shots.length, 6));
  assert.deepEqual(shots[0], [1, 2, 3, 4]);
  unit(5).motion = 'WALK';
  unit(1).motion = 'FLY';
  assert.ok(runUntil(() => shots.length === 2, 6));
  assert.deepEqual(shots[1], [2, 3, 4, 5]);
});

test('an attached burn follows a lifted target without the caster or SP gain but can trigger a full skill', () => {
  const { b, u, step, hit, hits, e } = field();
  hit();
  b.kill(e);
  b.addBuff(u, { key: 'lift', flags: { liftoff: true } });
  u.skill.setSpTotal(9);
  step(10);
  const { source, dmg, amount } = hits[1];
  assert.equal(source, null);
  assert.deepEqual([dmg.type, dmg.attackType, dmg.applyWay, dmg.noSp, amount], ['arts', 'BUFF', 'NONE', true, 20]);
  assert.equal(u.skill.spTotal, 9);
  b.removeBuff(u, 'lift');
  u.skill.setSpTotal(10);
  step(10);
  assert.equal(u.skill.activations, 1);
  assert.equal(b.errorCount, 0);
});

test('the blocked blast is ground arts splash, pauses on stun and resets after a retreat', () => {
  const { b, e, u, step, hits, runUntil } = field({ distance: 0 });
  e.atkCd = 999;
  step(180);
  assert.equal(e.blockedBy, u);
  b.retreat(u);
  step(2);
  assert.ok(!e.blockedBy);
  assert.ok(b.redeploy(u, { tile: [10, 6] }));
  step(200);
  assert.equal(e.blockedBy, u);
  b.applyStatus(e, 'stun', { duration: 2 });
  step(120);
  assert.equal(hits.length, 0);
  assert.ok(runUntil(() => hits.length, 2));
  const { amount, dmg } = hits[0];
  assert.deepEqual([amount, dmg.attackType, dmg.applyWay, dmg.type, dmg.noSp], [1000, 'SPLASH', 'NONE', 'arts', false]);
  assert.equal(u.skill.spTotal, 1);
  assert.ok(e.alive);
});

test('half HP haste includes the tolerant boundary and can switch off and on again', () => {
  const { e, step } = field();
  assert.equal(e.s.maxHp, 40000);
  for (const [hp, aspd] of [[20001, 100], [20000, 140], [19999, 140], [20001, 100], [20000.3, 140], [20000.5, 100]]) {
    e.hp = hp;
    step(2);
    assert.equal(e.s.aspd, aspd);
  }
});
