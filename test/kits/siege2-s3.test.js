import { after, test } from 'node:test';
import { acquireTargets, effectiveProfile } from '../../server/sim/ai.js';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ version = 'act3autochess@V3_1_1', grade = 'a', ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, autoFinish: false,
    units: [{
      uid: 1, row: 10, col: 4, chessId: 'chess_char_5_14_' + grade, skillIndex: 2, dir: 'RIGHT',
    }], ...opts });
  const { b, unit } = h;
  b.start();
  const u = unit(1);
  const enemy = (col = 3, row = 10) => h.spawn('enemy_1046_agent',
    { pos: [row, col], mods: { speedMul: 0, hpMul: 100, atkMul: 0 } });
  const targets = () => {
    b._buildEnemyIndex();
    return acquireTargets(b, u, effectiveProfile(u)).map(e => e.id);
  };
  assert.ok(u.skill.activate('test', { free: true }));
  assert.ok(h.runUntil(() => u.skill.active, 2));
  return { ...h, u, enemy, targets };
}

test('Siege S3 extends to the actual enemy blocked by a lion, not an unblocked neighbor on the same tile', () => {
  const { b, u, enemy, targets, step } = field();
  const a = enemy(), other = enemy();
  assert.ok(b._checkBlock(a));
  const lion = a.blockedBy;
  assert.equal(lion.ownerUnit, u);
  assert.ok(!b._checkBlock(other));
  step();
  assert.deepEqual(targets(), [a.id]);
  assert.ok(!u.extraRangeKeys);
  b.releaseBlocked(lion);
  assert.deepEqual(targets(), []);
  assert.ok(b._checkBlock(other));
  assert.deepEqual(targets(), [other.id]);
  b.retreat(lion);
  assert.deepEqual(targets(), []);
  assert.equal(b.errorCount, 0);
});

test('ordinary and friendly block candidates merge once before the grade and extra target cap', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, enemy, targets } = field({ grade });
    const overlap = enemy(5), far = enemy(), flank = enemy(4, 9), near = enemy(5);
    for (const e of [overlap, far, flank]) assert.ok(b._checkBlock(e));
    const extra = grade === 'a' ? 2 : 3;
    assert.equal(targets().length, extra);
    b.addBuff(u, { key: 'extra', mods: { maxTargets: 2 } });
    const flyer = enemy(5);
    flyer.motion = 'FLY';
    assert.deepEqual(new Set(targets()), new Set([overlap, far, flank, near].map(e => e.id)));
    assert.equal(targets().length, 4);
    assert.equal(b.errorCount, 0);
  }
});

test('Siege S3 includes other allied operators and respects the area around the caster', () => {
  const { b, u, enemy, targets, unit } = field({ units: [
    { uid: 1, chessId: 'chess_char_5_14_a', row: 10, col: 4, dir: 'RIGHT', skillIndex: 2 },
    { uid: 2, chessId: 'chess_char_1_06_a', row: 10, col: 3 },
    { uid: 3, chessId: 'chess_char_1_06_a', row: 10, col: 6 },
  ] });
  const a = enemy(), far = enemy(6);
  assert.ok(b._checkBlock(a) && b._checkBlock(far));
  assert.equal(a.blockedBy, unit(2));
  assert.equal(far.blockedBy, unit(3));
  assert.deepEqual(targets(), [a.id]);
  u.skill.end('test');
  assert.deepEqual(targets(), []);
});

test('older Siege S3 retains the extra tile selector', () => {
  for (const opts of [{ round: 14 }, { version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }]) {
    const { b, enemy, targets, step } = field(opts);
    const a = enemy(), other = enemy();
    assert.ok(b._checkBlock(a));
    step();
    assert.deepEqual(new Set(targets()), new Set([a.id, other.id]));
  }
});

function windup(opts = {}) {
  const h = field(opts);
  const { b, u, enemy, runUntil } = h;
  const first = enemy(5);
  const attacks = [];
  b.on('attack', c => { if (c.attacker === u) attacks.push(c.targets.map(t => t.id)); });
  assert.ok(runUntil(() => u.swing?.prof.isSkill, 1));
  assert.deepEqual(u.swing.targets.map(t => t.id), [first.id]);
  return { ...h, first, attacks, wind: u.swing.wind };
}

test('S3 adds a new ally-blocked target on release but keeps its legal primary inside the cap', () => {
  for (const late of [1, 2]) {
    const { b, u, first, attacks, enemy, wind, step } = windup();
    const newcomer = enemy();
    assert.ok(b._checkBlock(newcomer));
    if (late === 2) {
      b.addBuff(newcomer, { key: 'top', mods: { taunt: 10 } });
      b.addBuff(enemy(5), { key: 'second', mods: { taunt: 5 } });
    }
    step(wind);
    assert.equal(attacks.length, 1);
    assert.deepEqual(new Set(attacks[0]), new Set([first.id, newcomer.id]));
    assert.ok(u.skill.active);
    assert.equal(b.errorCount, 0);
  }
});

test('S3 restores the living primary after a lost block, but stun and skill end still cut the strike', () => {
  for (const stop of ['blocker', 'stun', 'end']) {
    const { b, u, step, enemy, runUntil } = field();
    const old = enemy();
    assert.ok(b._checkBlock(old));
    const attacks = [];
    b.on('attack', c => { if (c.attacker === u) attacks.push(c.targets.map(t => t.id)); });
    assert.ok(runUntil(() => !!u.swing, 1));
    const wind = u.swing.wind;
    enemy(5);
    if (stop === 'blocker') b.kill(old.blockedBy);
    if (stop === 'stun') b.applyStatus(u, 'stun', { duration: 1 });
    if (stop === 'end') u.skill.stop();
    step(wind);
    assert.deepEqual(attacks, stop === 'blocker' ? [[old.id]] : []);
    assert.equal(b.errorCount, 0);
  }
});

test('other rounds retain native S3 late targeting', () => {
  const { first, attacks, wind, enemy, step } = windup({ round: 14 });
  const second = enemy(5);
  step(wind);
  assert.deepEqual(attacks, [[first.id, second.id]]);
});

test('S3 replaces the last pick even outside the block range, but never restores a dead or replaced life', () => {
  for (const mode of ['empty', 'full', 'dead', 'replaced']) {
    const { b, u, enemy, runUntil, step } = field();
    const old = enemy();
    assert.ok(b._checkBlock(old));
    const hits = [];
    b.on('attack', c => { if (c.attacker === u) hits.push(c.targets.map(t => t.id)); });
    assert.ok(runUntil(() => !!u.swing, 1));
    const wind = u.swing.wind;
    b.retreat(old.blockedBy);
    assert.equal(old.blockedBy, null);
    const expected = [];
    if (mode !== 'empty') {
      const next = enemy(5);
      b.addBuff(next, { key: 'priority', mods: { taunt: 10 } });
      expected.push(next.id);
      if (mode === 'full') enemy(5);
    }
    if (mode === 'dead') b.kill(old);
    else if (mode === 'replaced') old.deploySeq++;
    else expected.push(old.id);
    step(wind);
    assert.deepEqual(hits, [expected], mode);
    assert.equal(b.errorCount, 0);
  }
});

test('Siege S3 excludes invulnerable enemies only from the allied block extension', () => {
  const { b, u, enemy, targets, step, runUntil } = field();
  const a = enemy(), other = enemy();
  const lion = b.allyUnits.find(t => t.ownerUnit === u && t.tileC === 3 && t.tileR === 10);
  b.addBuff(lion, { key: 'two', mods: { blockCnt: 1 } });
  assert.ok(b._checkBlock(a) && b._checkBlock(other));
  b.addBuff(a, { key: 'immune', flags: { invulnerable: true } });
  const near = enemy(5);
  b.addBuff(near, { key: 'immune', flags: { invulnerable: true } });
  assert.deepEqual(new Set(targets()), new Set([other.id, near.id]));
  b.removeBuff(a, 'immune');
  b.addBuff(a, { key: 'top', mods: { taunt: 10 } });
  assert.ok(runUntil(() => !!u.swing, 1));
  assert.equal(u.swing.targets[0], a);
  b.addBuff(a, { key: 'immune', flags: { invulnerable: true } });
  const hp = a.hp;
  const hits = [];
  b.on('attack', c => { if (c.attacker === u) hits.push(c.targets.map(t => t.id)); });
  step(u.swing.wind);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].at(-1), a.id);
  assert.equal(a.hp, hp);
  assert.equal(b.errorCount, 0);
});
