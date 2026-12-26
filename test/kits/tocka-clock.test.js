import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ pair = false, grade = 'a', version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const caster = 'chess_char_5_25_' + grade;
  const units = [caster, 'chess_char_3_23_a', 'chess_char_3_23_a'].map((chessId, i) =>
    ({ uid: i + 1, row: 10, col: 3 + i, dir: 'RIGHT', chessId, skillIndex: i ? 1 : 2 }));
  if (pair) units.push({ uid: 4, row: 11, col: 3, dir: 'RIGHT', chessId: caster, skillIndex: 2 });
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, autoFinish: false, units, ...opts });
  const { b, unit, runUntil } = h;
  b.start();
  const u = unit(1), a = unit(2), next = unit(3);
  a.skill.setSpTotal(19);
  next.skill.setSpTotal(5);
  assert.ok(u.skill.activate('test', { free: true }));
  if (pair) assert.ok(unit(4).skill.activate('test', { free: true }));
  assert.ok(runUntil(() => u.skill.active, 2));
  const gains = [];
  b.on('spGain', c => { if (c.reason === 'skill') gains.push(c.unit.uid); });
  return { ...h, u, a, next, gains };
}

test('the next holder waits 30 updates even after 29 updates on the previous one', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, a, next, step, gains } = field({ grade });
    step(29);
    assert.deepEqual(gains, []);
    assert.ok(a.skill.activate('test', { free: true }));
    assert.ok(!a.findBuff('tocka:s3:' + u.id));
    assert.ok(next.findBuff('tocka:s3:' + u.id));
    step();
    assert.deepEqual(gains, []);
    step(28);
    b.releaseBlocked(next);
    assert.ok(b.moveRedeploy(next, 12, 6));
    assert.deepEqual(gains, []);
    step();
    assert.deepEqual(gains, [3]);
    assert.equal(b.errorCount, 0);
  }
});

test('S3 consumes the full or locked bar tick and preserves Q32 residuals', () => {
  const { a, u, b, step, gains } = field();
  a.skill.setSpTotal(a.skill.spCost);
  step(30);
  a.skill.setSpTotal(0);
  b.addBuff(a, { key: 'lock', flags: { noSp: true } });
  step(30);
  b.removeBuff(a, 'lock');
  step(29);
  assert.deepEqual(gains, []);
  step();
  assert.deepEqual(gains, [2]);
  step(210);
  assert.equal(gains.length, 8);
  step(30);
  assert.equal(gains.length, 8);
  step();
  assert.equal(gains.length, 9);
  assert.equal(u.mem.tockaSpAcc, undefined);
  assert.equal(b.errorCount, 0);
});

test('two sources tick independently, interrupted or withdrawn sources cannot pay', () => {
  const { u, unit, b, gains, step } = field({ pair: true });
  step(30);
  assert.deepEqual(gains, [2, 2]);
  u.skill.end('interrupt');
  step(30);
  assert.deepEqual(gains, [2, 2, 2]);
  b.retreat(unit(4));
  step(30);
  assert.deepEqual(gains, [2, 2, 2]);
  assert.equal(b.errorCount, 0);
});

test('outside regulation, a transfer retains the original caster clock', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_single_18' }]) {
    const { u, a, step, gains } = field(opts);
    step(29);
    assert.ok(u.mem.tockaSpAcc > 0.9);
    assert.ok(a.skill.activate('test', { free: true }));
    step();
    assert.deepEqual(gains, [3]);
  }
});

function choose({ a = '3_23', next = '3_23', prepare, round = 11 } = {}) {
  const raw = getVersionData('act3autochess@V3_1_1');
  setGameData(raw);
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round, autoFinish: false,
    units: ['5_25', a, next].map((id, i) => ({ uid: i + 1, row: 10, col: 3 + i, dir: 'RIGHT',
      chessId: 'chess_char_' + id + '_a', skillIndex: i ? 1 : 2 })) });
  h.b.start();
  const u = h.unit(1), first = h.unit(2), last = h.unit(3);
  for (const ally of [first, last]) {
    ally.skill.setSpTotal(0);
    h.b.addBuff(ally, { key: 'freezeBar', flags: { noSp: true } });
  }
  prepare?.(first, last);
  assert.ok(u.skill.activate('test', { free: true }));
  assert.ok(h.runUntil(() => u.skill.active, 2));
  assert.equal(h.b.errorCount, 0);
  const held = () => [first, last].filter(t => t.findBuff('tocka:s3:' + u.id)).map(t => t.uid);
  return { ...h, first, last, held };
}

test('S3 favors an idle skill at zero over a newer passive or an active skill with stored SP', () => {
  assert.deepEqual(choose({ next: '2_06' }).held(), [2]);
  const charge = (_, last) => {
    assert.ok(last.skill.activate('test', { free: true }));
    last.skill.sp = 12;  // Model a remaining charge without changing this fixture’s timed skill.
    assert.ok(last.skill.spTotal > 0);
  };
  assert.deepEqual(choose({ prepare: charge }).held(), [2]);
  assert.deepEqual(choose({ next: '2_06', round: 14 }).held(), [3]);
});

test('S3 falls back to running skills, then to passives in creation order; airborne Contrail is excluded', () => {
  const prepare = (_, last) => assert.ok(last.skill.activate('test', { free: true }));
  assert.deepEqual(choose({ a: '2_06', prepare }).held(), [3]);
  assert.deepEqual(choose({ a: '2_06', next: '2_06' }).held(), [3]);
  const { last, held } = choose({ a: '2_06', next: '2_11', prepare });
  assert.ok(last.s.flags.liftoff);
  assert.deepEqual(held(), [2]);
});

test('an S3 transfer excludes its own holder, not a redeployed neighbor, and cannot select itself', () => {
  for (const redeploy of [false, true]) {
    const { b, first, last, held } = choose({ next: '2_06' });
    assert.deepEqual(held(), [2]);
    b.retreat(last);
    if (redeploy) assert.ok(b.redeploy(last, { free: true }));
    assert.ok(first.skill.activate('test', { free: true }));
    assert.deepEqual(held(), redeploy ? [3] : []);
    assert.equal(b.errorCount, 0);
  }
});

const gift = (holder, source) => holder.findBuff('tocka:s3:atk:' + source.id);
function bonus(holder, source, expected) {
  const amount = gift(holder, source)?.mods.atkPct;
  assert.ok(Math.abs(amount - expected) < 1e-9, `uid ${holder.uid}: ${amount} vs ${expected}`);
}

test('each S3 gift decays on updates 331 through 451 even after S3 ends', () => {
  for (const [grade, initial, dec] of [['a', 0.7, 0.047], ['b', 0.9, 0.06]]) {
    const { u, a, b, next, step } = field({ grade });
    for (const ally of [next, u]) b.addBuff(ally, { key: 'freezeBar', flags: { noSp: true } });
    step(29);
    assert.ok(a.skill.activate('test', { free: true }));
    u.skill.end('interrupt');
    let elapsed = 0;
    for (const [tick, drops] of [[1, 0], [30, 1], [300, 10], [330, 10], [331, 11],
      [360, 11], [361, 12], [391, 13], [421, 14], [450, 14]]) {
      step(tick - elapsed);
      elapsed = tick;
      for (const target of [a, u]) bonus(target, u, initial - dec * drops);
    }
    step();
    for (const target of [a, u]) assert.equal(gift(target, u), null);
    assert.equal(b.errorCount, 0);
  }
});

test('a same-tick transfer restarts only the replaced gifts, without stacking', () => {
  const { u, a, b, next, step } = field();
  b.emit('skillStart', { unit: a, skill: a.skill });
  step(29);
  const old = gift(a, u);
  b.emit('skillStart', { unit: next, skill: next.skill });
  b.emit('skillStart', { unit: a, skill: a.skill });
  assert.ok(old && old !== gift(a, u));
  step();
  for (const target of [a, u, next]) {
    bonus(target, u, 0.7);
    assert.equal(target.buffs.filter(bf => bf.key === old.key).length, 1);
  }
  step(29);
  for (const target of [a, u, next]) bonus(target, u, 0.653);
  assert.equal(b.errorCount, 0);
});

test('two casters grant independent bonuses and a new life cannot inherit the old holder clock', () => {
  const { b, a, u, step, unit } = field({ pair: true });
  const other = unit(4);
  assert.ok(a.skill.activate('test', { free: true }));
  step(29);
  for (const source of [u, other]) bonus(a, source, 0.7);
  b.retreat(a);
  assert.ok(b.redeploy(a, { free: true }));
  step();
  for (const source of [u, other]) {
    assert.equal(gift(a, source), null);
    bonus(source, source, 0.653);
  }
  assert.equal(b.errorCount, 0);
});

test('the old timer still drops the eleventh increment on update 330 outside regulation', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const { u, a, b, step } = field(opts);
    assert.ok(a.skill.activate('test', { free: true }));
    step(330);
    bonus(a, u, 0.183);
    assert.equal(b.errorCount, 0);
  }
});

test('S3 triggers belong to the source life, including an immediate same-UID return', () => {
  for (const reason of ['killed', 'retreat', 'reentry']) {
    const { u, a, next, b, step, gains } = field();
    const key = 'tocka:s3:' + u.id;
    assert.ok(a.findBuff(key));
    if (reason === 'reentry') b.on('death', ({ unit }) => {
      if (unit !== u) return;
      b.redeploy(u);
      b.emit('skillStart', { unit: a });
    }, { priority: 90 });
    next.hp = 1;
    if (reason === 'retreat') b.retreat(u);
    else b.kill(u);
    if (reason === 'reentry') assert.ok(u.alive);
    assert.ok(!a.findBuff(key) && !next.findBuff(key));
    assert.ok(!a.findBuff('tocka:s3:atk:' + u.id));
    assert.ok(!u.findBuff('tocka:snow'));
    assert.equal(next.hp, 1);
    step(30);
    assert.deepEqual(gains, []);
    assert.equal(b.errorCount, 0);
  }
});

test('only the exiting S3 passive loses its trigger, earned bonuses continue', () => {
  const { b, a, next, u, unit, step } = field({ pair: true });
  const other = unit(4);
  const key = 'tocka:s3:' + u.id;
  const atk = 'tocka:s3:atk:' + u.id;
  next.skill.setSpTotal(next.skill.spCost);
  u.skill.end('duration');
  b.applyStatus(u, 'stun', { duration: 1 });
  assert.ok(a.findBuff(key));
  b.emit('skillStart', { unit: a });
  assert.ok(a.findBuff(atk) && next.findBuff(key));
  b.retreat(u);
  assert.ok(!next.findBuff(key) && next.findBuff('tocka:s3:' + other.id));
  step(31);
  assert.ok(a.findBuff(atk)?.mods.atkPct > 0);
  assert.equal(b.errorCount, 0);
});

test('a departed holder cannot transfer, and legacy S3 keeps its source-exit behavior', () => {
  for (const round of [9, 14]) {
    const { b, u, a, next } = field({ round });
    const key = 'tocka:s3:' + u.id;
    if (round === 14) {
      b.retreat(u);
      assert.ok(a.findBuff(key));
    } else {
      b.retreat(a);
      assert.ok(!a.findBuff(key) && !next.findBuff(key));
      b.retreat(u);
    }
    assert.equal(b.errorCount, 0);
  }
});

test('Night checks ground eligibility at healing time, after granting SP even without a patient', () => {
  for (const mode of ['flying', 'lift', 'landed', 'alone', 'legacy']) {
    const { b, u, a, next } = field({ round: mode === 'legacy' ? 14 : 11 });
    u.skill.end('duration');
    u.skill.setSpTotal(0);
    next.hp = 1;
    if (mode !== 'alone') a.hp = a.s.maxHp / 2;
    const before = a.hp;
    if (mode === 'flying') next.motion = 'FLY';
    else b.addBuff(next, { key: 'flight', flags: { liftoff: true } });
    if (mode === 'landed') b.removeBuff(next, 'flight');
    b.emit('skillStart', { unit: a });
    assert.equal(next.hp > 1, mode === 'landed' || mode === 'legacy', mode);
    assert.equal(a.hp > before, mode === 'lift' || mode === 'flying', mode);
    assert.equal(u.skill.spTotal, 2);
    assert.equal(b.errorCount, 0);
  }
});

test('a successful S3 transfer rearms a single snow mark without changing arrows in flight', () => {
  for (const grade of ['a', 'b']) {
    const { u, a, next, b, spawn } = field({ grade });
    const e = spawn('enemy_1046_agent', { pos: [10, 5.2], mods: { hpMul: 1000 } });
    const other = spawn('enemy_1046_agent', { pos: [10, 5.4], mods: { hpMul: 1000 } });
    b._buildEnemyIndex();
    const hits = [];
    b.on('damaged', ({ source, target }) => { if (source === u) hits.push(target.id); });
    const fly = () => { for (let i = 0; i < 8; i++) { b.tickCount++; b.projectiles.update(b.dt); } };
    u.skill.end('test');
    assert.ok(u.findBuff('tocka:snow'));
    assert.ok(b.forceAttack(u, [e]));
    assert.ok(!u.findBuff('tocka:snow'));
    fly();
    assert.deepEqual(hits.splice(0), [e.id, other.id]);
    assert.ok(b.forceAttack(u, [e]));
    assert.ok(a.skill.activate('test', { free: true }));
    assert.ok(next.findBuff('tocka:s3:' + u.id));
    assert.ok(u.findBuff('tocka:snow'));
    assert.ok(next.skill.activate('test', { free: true }));
    assert.ok(a.findBuff('tocka:s3:' + u.id));
    assert.equal(u.buffs.filter(x => x.key === 'tocka:snow').length, 1);
    fly();
    assert.deepEqual(hits.splice(0), [e.id]);
    assert.ok(b.forceAttack(u, [e]));
    assert.ok(!u.findBuff('tocka:snow'));
    fly();
    assert.deepEqual(hits, [e.id, other.id]);
    assert.equal(b.errorCount, 0);
  }
});

test('no new mark without a recipient, after source retreat, or from a legacy transfer', () => {
  for (const why of ['none', 'gone', 'legacy']) {
    const { b, u, a, next } = field({ round: why === 'legacy' ? 14 : 11 });
    b.removeBuff(u, 'tocka:snow');
    if (why === 'none') b.retreat(next);
    if (why === 'gone') b.retreat(u);
    assert.ok(a.skill.activate('test', { free: true }));
    assert.equal(!!next.findBuff('tocka:s3:' + u.id), why === 'legacy');
    assert.ok(!u.findBuff('tocka:snow'));
    assert.equal(b.errorCount, 0);
  }
});
