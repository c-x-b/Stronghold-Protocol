import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', skillIndex = 1, ...opts } = {}) {
  const raw = getVersionData('act3autochess@V3_1_1');
  setGameData(raw);
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, autoFinish: false,
    units: [{ uid: 1, row: 10, col: 3, chessId: 'chess_char_2_11_' + grade, skillIndex, dir: 'RIGHT' }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  const attacks = [], hits = [];
  b.on('attack', c => { if (c.attacker === u) attacks.push(c.isSkill); });
  b.on('damaged', c => { if (c.source === u) hits.push(c); });
  const enemy = (distance = 1, air = false) => {
    const e = h.spawn('enemy_1046_agent', { pos: [10, 3 + distance], mods: { hpMul: 1000, speedMul: 0, defMul: 0 } });
    if (air) e.motion = 'FLY';
    return e;
  };
  const cast = () => assert.ok(u.skill.activate('test', { free: true }));
  return { ...h, u, enemy, attacks, hits, cast };
}

test('S2 starts its clock and ATK before the targetless takeoff, independent of ASPD', () => {
  for (const [grade, aspd, ratio] of [['a', 0, 1.45], ['b', 200, 1.6]]) {
    const { u, b, step, cast, attacks, enemy } = field({ grade });
    if (aspd) b.addBuff(u, { key: 'speed', mods: { aspd } });
    const atk = u.s.atk;
    cast();
    assert.equal(u.s.atk, atk * ratio);
    assert.equal(u.skill.timeLeft, 30);
    assert.ok(!u.s.flags.liftoff);
    step();
    assert.ok(u.s.flags.liftoff && u.s.flags.blockFly);
    assert.equal(u.s.def, u.base.def);
    enemy();
    step(29);
    assert.ok(u.findBuff('ctrail:transition'));
    assert.equal(u.swing, null);
    assert.deepEqual(attacks, []);
    step();
    assert.ok(!u.findBuff('ctrail:transition'));
    assert.equal(u.swing, null);
    step();
    assert.ok(u.swing?.prof.isSkill);
    assert.ok(u.skill.timeLeft < 29);
    assert.equal(b.errorCount, 0);
  }
});

test('the cast clips the old swing, then takeoff releases ground once and keeps any new flying block', () => {
  const { b, u, step, cast, enemy, runUntil, attacks } = field();
  const ground = enemy(0);
  assert.ok(b._checkBlock(ground));
  assert.ok(runUntil(() => !!u.swing, 1));
  cast();
  assert.equal(u.swing, null);
  assert.equal(ground.blockedBy, u);
  step();
  assert.ok(!ground.blockedBy);
  const flyer = enemy(0, true);
  assert.ok(b._checkBlock(flyer));
  step(30);
  assert.deepEqual(attacks, []);
  assert.equal(flyer.blockedBy, u);
  assert.equal(b.errorCount, 0);
});

test('an old released bolt survives takeoff, a withdrawn transition does not survive redeployment', () => {
  const { b, u, step, cast, enemy, hits } = field();
  const target = enemy();
  assert.ok(b.forceAttack(u, [target]));
  cast();
  assert.equal(b.projectiles.list.length, 1);
  step(5);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].dmg.isSkill, false);
  b.retreat(u);
  assert.ok(b.redeploy(u, { free: true }));
  step(32);
  assert.ok(!u.s.flags.liftoff && !u.findBuff('ctrail:transition'));
  assert.equal(b.errorCount, 0);
});

test('S1 and other boards retain immediate takeoff', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_single_18' }, { skillIndex: 0 }]) {
    const { u, cast } = field(opts);
    if (opts.skillIndex !== 0) cast();
    assert.ok(u.s.flags.liftoff);
    assert.ok(!u.findBuff('ctrail:transition'));
  }
});

test('landing ends the skill first, then switches the airborne block and talent at recovery', () => {
  const { b, u, step, cast, enemy, attacks } = field();
  const def = u.s.def;
  const atk = u.s.atk;
  const ends = [];
  b.on('skillEnd', c => ends.push(c.reason));
  cast();
  step(31);
  const flyer = enemy(0, true);
  assert.ok(b._checkBlock(flyer));
  u.skill.timeLeft = 0.01;
  step();
  assert.deepEqual(ends, ['duration']);
  assert.equal(u.s.atk, atk);
  const ground = enemy(0);
  assert.ok(!b._checkBlock(ground));
  step(30);
  assert.ok(u.s.flags.liftoff && u.s.flags.blockFly);
  assert.equal(u.s.def, u.base.def);
  assert.equal(flyer.blockedBy, u);
  assert.ok(!ground.blockedBy);
  assert.equal(u.swing, null);
  assert.deepEqual(attacks, []);
  step();
  assert.ok(!u.s.flags.liftoff && !u.s.flags.blockFly);
  assert.equal(u.s.def, def);
  assert.ok(!flyer.blockedBy);
  assert.ok(ground.blockedBy === u || b._checkBlock(ground));
  assert.equal(u.swing, null);
  step();
  assert.ok(u.swing && !u.swing.prof.isSkill);
  assert.equal(b.errorCount, 0);
});

test('landing recovery cannot ground a new S2 or a new life, even across the original finish tick', () => {
  for (const replace of [false, true]) {
    const { b, u, step, cast, enemy } = field();
    cast();
    step(31);
    const flyer = enemy(0, true);
    assert.ok(b._checkBlock(flyer));
    u.skill.end('interrupt');
    step(28);
    if (replace) {
      b.retreat(u);
      assert.ok(b.redeploy(u, { free: true }));
      assert.ok(!u.s.flags.liftoff);
    }
    cast();
    step(4);
    assert.ok(u.s.flags.liftoff && u.findBuff('ctrail:transition'));
    assert.equal(flyer.blockedBy, u);
    step(27);
    assert.ok(u.s.flags.liftoff && !u.findBuff('ctrail:transition'));
    assert.equal(flyer.blockedBy, u);
    assert.equal(b.errorCount, 0);
  }
});

test('S2 selects two ground enemies then a fourth-ranked flyer at windup and ignores late taunts', () => {
  const { b, u, step, cast, enemy, attacks } = field();
  cast();
  step(31);
  const a = enemy(), c = enemy(), third = enemy(), flyer = enemy(1, true);
  for (const g of [a, c, third]) b.addBuff(g, { key: 'priority', mods: { taunt: 1 } });
  step();
  assert.deepEqual(u.swing.targets.map(t => t.id), [a.id, c.id, flyer.id]);
  b.addBuff(enemy(), { key: 'priority', mods: { taunt: 10 } });
  step(u.swing.wind);
  assert.deepEqual(attacks, [true]);
  assert.deepEqual(b.projectiles.list.map(p => p.target.id), [a.id, c.id, flyer.id]);
  assert.equal(b.errorCount, 0);
});

test('S2 never fills an empty or lost lock during windup, including a new life of the same target', () => {
  for (const loss of ['none', 'first', 'all']) {
    const { b, u, step, cast, enemy, attacks } = field();
    cast();
    step(31);
    const a = enemy();
    const second = loss === 'first' ? enemy() : null;
    step();
    if (second) b.kill(a);
    if (loss === 'all') a.deploySeq++;
    enemy();
    enemy(1, true);
    step(u.swing.wind);
    assert.deepEqual(attacks, loss === 'all' ? [] : [true]);
    assert.deepEqual(b.projectiles.list.map(p => p.target.id), loss === 'all' ? [] : [(second ?? a).id]);
    assert.equal(b.errorCount, 0);
  }
});

test('the blocked flyer is selected once even when also in range', () => {
  const { b, u, step, cast, enemy } = field();
  cast();
  step(31);
  const a = enemy(), c = enemy(), flyer = enemy(0, true);
  assert.ok(b._checkBlock(flyer));
  step();
  assert.deepEqual(u.swing.targets.map(t => t.id), [flyer.id, a.id, c.id]);
  assert.equal(b.errorCount, 0);
});
