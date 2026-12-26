import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';
import { canTargetEnemy } from '../../server/sim/targeting.js';

after(() => { setGameData(null); resetData(); });

const token = 'token_10022_kazema_shadow';
const buff = 'kazema_s_2[token]';
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`);

function field({ version = 'act3autochess@V3_1_1', gold = false, skillIndex = 1, ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const chessId = version === 'act3autochess@V3_1' ? 'chess_char_3_24_a' : gold ? 'chess_char_3_23_b' : 'chess_char_3_23_a';
  const h = makeBattle({ data: new DataSource(data), modeId: 'mode_multi_abyss', round: 8, autoFinish: false,
    units: [{ uid: 1, chessId, skillIndex, row: 10, col: 4, dir: 'RIGHT' }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  const hits = [];
  b.on('damaged', ({ source, dmg }) => {
    if (source?.defId === token) hits.push([dmg.type, dmg.amount]);
  });
  const cast = () => {
    assert.ok(u.skill.activate('test', { free: true }));
    assert.equal(b.errorCount, 0);
    return u.mem.doll;
  };
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, u, hits, cast, check };
}

test('S2 buffs the independent doll before its single talent burst and ordinary hits', () => {
  for (const [gold, base, bonus, atk] of [[false, 633, 0.7, 1076.1], [true, 737, 0.9, 1400.3]]) {
    const { u, cast, check, hits, spawn, step } = field({ gold });
    spawn('enemy_1046_agent', { pos: [10, 5], mods: { speedMul: 0, hpMul: 100 } });
    const hp = u.hp;
    const doll = cast();
    assert.equal(doll.base.atk, base);
    assert.equal(doll.findBuff(buff).timeLeft, 20);
    close(doll.s.atk, atk);
    close(u.s.atk, u.base.atk * (1 + bonus));
    assert.equal(u.hp, hp / 2);
    assert.equal(doll.hp, doll.s.maxHp);
    step(25);
    assert.deepEqual(hits.map(h => h[0]), ['arts', 'phys']);
    close(hits[0][1], atk * 2.75);
    close(hits[1][1], atk);
    u.skill.end('test');
    assert.equal(doll.alive, false);
    assert.equal(u.mem.doll, null);
    check();
  }
});

test('a pre-existing ATK bonus on the doll adds to the skill percentage', () => {
  const { b, u, cast, check } = field();
  b.on('deploy', ({ unit }) => {
    if (unit.defId === token) b.addBuff(unit, { key: 'other', mods: { atkPct: 0.2 } });
  });
  const doll = cast();
  close(doll.s.atk, 633 * 1.9);
  close(u.s.atk, 594 * 1.7);
  b.kill(doll);
  u.skill.end('test');
  assert.equal(u.mem.doll, null);
  const second = cast();
  assert.notEqual(second, doll);
  close(second.s.atk, 633 * 1.9);
  b.retreat(u);
  assert.equal(second.alive, false);
  check();
});

test('a failed summon or exit in the deploy hook leaves no active buff or orphan doll', () => {
  for (const stop of ['full', 'owner', 'token']) {
    const { b, u, cast, check, hits } = field();
    if (stop === 'full') {
      for (let row = 9; row <= 11; row++) for (let col = 3; col <= 5; col++) {
        if (row !== 10 || col !== 4) b.spawnDevice('block', row, col);
      }
    }
    let spawned;
    b.on('deploy', ({ unit }) => {
      if (unit.defId !== token) return;
      spawned = unit;
      if (stop === 'owner') b.retreat(u);
      if (stop === 'token') b.kill(unit);
    });
    assert.ok(!cast());
    assert.equal(!!spawned, stop !== 'full');
    assert.ok(!spawned?.alive && !spawned?.findBuff(buff));
    assert.deepEqual(hits, []);
    check();
  }
});

test('the lethal-hit substitute and S1 never grant the token modifier to the owner', () => {
  for (const skillIndex of [0, 1]) {
    const { b, u, step, check } = field({ skillIndex });
    if (skillIndex === 0) assert.ok(u.skill.activate('test', { free: true }));
    b.dealDamage(null, u, { type: 'true', amount: 1e7 });
    step();
    assert.ok(u.findBuff('trait:substitute'));
    assert.ok(!u.findBuff(buff) && !u.mem.doll);
    check();
  }
});

test('other rounds, modes and versions keep the existing doll stats', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }, { round: 14 }]) {
    const { cast, check } = field(opts);
    const doll = cast();
    assert.equal(doll.s.atk, doll.base.atk);
    assert.ok(!doll.findBuff(buff));
    check();
  }
});

test('both origami bursts select only current ground units, independently of ordinary substitute attacks', () => {
  for (const substitute of [false, true]) {
    const { b, u, spawn, cast, step, check } = field();
    const target = () => spawn('enemy_1046_agent', { pos: [10, 5], mods: { speedMul: 0, hpMul: 100 } });
    const ground = target(), air = target(), floating = target(), grounded = target(), invalid = target();
    air.motion = grounded.motion = 'FLY';
    b.applyStatus(floating, 'levitate', { duration: 1 });
    b.applyStatus(grounded, 'groundbind', { duration: 1 });
    b.addBuff(invalid, { key: 'hidden', flags: { untargetable: true } });
    const hits = [];
    b.on('damaged', ({ target: e, dmg }) => { if (dmg.type === 'arts') hits.push(e.id); });
    if (substitute) b.dealDamage(null, u, { type: 'true', amount: 1e7 });
    else cast();
    step(substitute ? 1 : 7);
    assert.deepEqual(hits, [ground.id, grounded.id]);
    if (substitute) assert.ok(canTargetEnemy(u, air, u.profile));
    check();
  }
});

test('an all-air group takes no burst on the current board only', () => {
  for (const [round, count] of [[8, 0], [14, 1]]) {
    const { spawn, cast, hits, step, check } = field({ round });
    const air = spawn('enemy_1046_agent', { pos: [10, 5], mods: { speedMul: 0, hpMul: 100 } });
    air.motion = 'FLY';
    cast();
    step(7);
    assert.equal(hits.filter(h => h[0] === 'arts').length, count);
    check();
  }
});

test('the independent doll reads its ATK, motion and proximity on its seventh buff update', () => {
  const { b, spawn, cast, step, check } = field();
  const target = col => spawn('enemy_1046_agent', { pos: [10, col], mods: { speedMul: 0, hpMul: 100 } });
  const out = target(5), into = target(8), flying = target(5), landing = target(5);
  b.addBuff(landing, { key: 'hover', flags: { float: true } });
  const hits = [];
  b.on('damaged', ({ source, target: e, dmg }) => { if (source?.defId === token && dmg.type === 'arts') hits.push([e.id, dmg.amount]); });
  const doll = cast();
  b.applyStatus(doll, 'stun', { duration: 1 });
  step(6);
  assert.deepEqual(hits, []);
  assert.equal(doll.findBuff('kazema_standin[damage]').timeLeft * 2 ** 32, 832);
  out.x = 8;
  into.x = 5;
  b.addBuff(flying, { key: 'hover', flags: { float: true } });
  b.removeBuff(landing, 'hover');
  b.addBuff(doll, { key: 'changed', mods: { atkPct: 0.2 } });
  step();
  assert.ok(!doll.canAct);
  assert.deepEqual(hits.map(h => h[0]), [into.id, landing.id]);
  for (const [, amount] of hits) close(amount, 633 * 1.9 * 2.75);
  step(9);
  assert.equal(hits.length, 2);
  check();
});

test('removing a doll or its marker cannot trigger its old expiry after the next cast', () => {
  for (const reason of ['dead', 'removed', 'ended']) {
    const { u, b, spawn, cast, step, hits, check } = field();
    spawn('enemy_1046_agent', { pos: [10, 5], mods: { speedMul: 0, hpMul: 100 } });
    const doll = cast();
    step(6);
    if (reason === 'dead') b.kill(doll);
    else if (reason === 'removed') b.removeBuff(doll, 'kazema_standin[damage]');
    else u.skill.end('test');
    step();
    assert.deepEqual(hits, []);
    if (u.skill.active) u.skill.end('test');
    const second = cast();
    assert.notEqual(second, doll);
    step(6);
    assert.deepEqual(hits, []);
    step();
    assert.deepEqual(hits.map(h => h[0]), ['arts']);
    check();
  }
});

test('both Kazemaru switches clear partial or full SP and restart a full recovery period', () => {
  for (const gold of [false, true]) {
    const { b, u, step, check } = field({ gold });
    const sk = u.skill, timer = sk._naturalSp;
    sk.setSpTotal(gold ? sk.spCost : 4);
    assert.equal(sk.charges, gold ? 1 : 0);
    timer.remaining = timer.period / 30;
    b.dealHPLose({ source: u, target: u, amount: 1e5 });
    assert.equal(u.form, 'doll');
    assert.equal(sk.spTotal, 0);
    assert.equal(sk.spProgress, 0);
    step(32);
    assert.equal(sk.spTotal, 0);
    sk.setSpTotal(4);
    timer.remaining = timer.period / 30;
    b.removeBuff(u, 'trait:substitute');
    assert.equal(u.form, null);
    assert.equal(sk.spTotal, 0);
    assert.equal(sk.spProgress, 0);
    step(30);
    assert.ok(u.s.flags.noSp);
    step(29);
    assert.equal(sk.spTotal, 0);
    step();
    assert.equal(sk.spTotal, 1);
    check();
  }
});

test('a paper doll does not reset the caster, but interrupting the caster before switching does', () => {
  const { b, u, step, cast, check } = field();
  const sk = u.skill;
  const doll = cast();
  const left = sk.spProgress;
  assert.ok(left > 0);
  b.kill(doll);
  assert.equal(sk.spProgress, left);
  assert.ok(sk.active);
  b.on('skillEnd', ({ unit }) => { if (unit === u) sk.setSpTotal(4); });
  b.dealHPLose({ source: u, target: u, amount: 1e5 });
  assert.equal(u.form, 'doll');
  assert.ok(!sk.active);
  assert.equal(sk.spTotal, 0);
  assert.equal(sk.spProgress, 0);
  step(32);
  sk.setSpTotal(4);
  b.dealHPLose({ source: u, target: u, amount: 1e5 });
  assert.equal(u.alive, false);
  assert.equal(sk.spTotal, 4);
  check();
});

test('legacy switches keep the saved SP', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_single_18' }]) {
    const { u, b } = field(opts);
    u.skill.setSpTotal(4);
    b.dealHPLose({ source: u, target: u, amount: 1e5 });
    assert.equal(u.form, 'doll');
    assert.equal(u.skill.spTotal, 4);
  }
});
