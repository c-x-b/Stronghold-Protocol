import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', skillIndex = 1, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 11, autoFinish: false, hooks: [],
    units: [{ uid: 1, chessId: 'chess_char_5_26_' + grade, skillIndex, row: 10, col: 4, dir: 'RIGHT' }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.skill.opReadyAt = Infinity;
  u.atkCd = 999;
  const spawn = (x = 6) => h.spawn('enemy_test', { pos: [10, x], def: enemyRec({ hp: 20000, speed: 0, atk: 0 }) });
  const hits = [], attacks = [];
  b.on('attack', c => { if (c.attacker === u) attacks.push(b.tickCount); });
  b.on('damaged', c => { if (c.source === u) hits.push({ ...c, tick: b.tickCount }); });
  const start = () => {
    b._buildEnemyIndex();
    assert.ok(u.skill.activate('test', { free: true }));
  };
  const bonus = () => u.findBuff('amiya3:s2atk')?.mods.atkPct ?? 0;
  return { ...h, u, hits, attacks, spawn, start, bonus };
}

test('medic Amiya counts eligible enemies once when S2Attack begins, capped at five', () => {
  for (const grade of ['a', 'b']) for (const count of [0, 2, 5, 6]) {
    const { b, u, hits, spawn, start, bonus } = field({ grade });
    for (let i = 0; i < count; i++) spawn();
    const hidden = spawn();
    b.addBuff(hidden, { key: 'hidden', flags: { untargetable: true } });
    spawn(10);
    start();
    assert.ok(u.skill.opening);
    assert.equal(bonus(), (grade === 'a' ? 0.2 : 0.25) * Math.min(count, 5));
    assert.equal(hits.length, 0);
    assert.equal(b.errorCount, 0);
  }
});

test('opening damage uses the prior stacks even when an enemy leaves or the hit is absorbed', () => {
  const { b, u, spawn, start, hits, runUntil, bonus } = field();
  const guard = spawn(), leaving = spawn();
  b.addBuff(guard, { key: 'guard', shieldHits: 1 });
  start();
  assert.equal(bonus(), 0.4);
  b.kill(leaving);
  const next = spawn();
  assert.ok(runUntil(() => hits.length > 0, 1.5));
  assert.deepEqual(hits.map(c => c.target.id), [guard.id]);
  assert.equal(hits[0].amount, 0);
  assert.ok(!next.findBuff('amiya3:s2') && !next.findBuff('slow'));
  assert.equal(bonus(), 0.4);
  u.skill.end('test');
  assert.equal(bonus(), 0);
  assert.equal(b.errorCount, 0);
});

test('a lead waits for the actual opening, and retreat cancels the pending hit and stacks', () => {
  for (const early of [false, true]) {
    const { b, u, spawn, start, hits, step, bonus } = field();
    u.skill.spec = { ...u.skill.spec, windup: 0.15 };
    spawn();
    start();
    assert.equal(bonus(), 0);
    spawn();
    if (!early) { step(7); assert.equal(bonus(), 0.4); }
    b.retreat(u);
    assert.ok(b.redeploy(u));
    u.atkCd = 999;
    step(46);
    assert.equal(hits.length, 0);
    assert.equal(bonus(), 0);
    assert.equal(b.errorCount, 0);
  }
});

test('outside regulation only damaging opening hits count', () => {
  for (const opts of [{ modeId: 'mode_multi_normal' }, { round: 14 }, { version: 'act3autochess@V3_1' }]) {
    const { b, bonus, start, spawn, step } = field(opts);
    b.addBuff(spawn(), { key: 'guard', shieldHits: 1 });
    spawn();
    start();
    assert.equal(bonus(), 0);
    step(36);
    assert.equal(bonus(), 0.2);
  }
});

test('S2 true damage and both incantation heals resolve together at the attack event', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, spawn, start, step, runUntil, attacks, hits } = field({ grade });
    const close = spawn(5), far = spawn(7);
    start();
    step(58);
    hits.length = 0;
    const heals = [];
    b.on('heal', c => { if (c.opts.tags?.includes('incantation')) heals.push(b.tickCount); });
    u.hp = 1;
    u.atkCd = 0;
    assert.ok(runUntil(() => attacks.length, 1));
    assert.deepEqual(hits.map(c => c.target.id).sort(), [close.id, far.id]);
    assert.ok(hits.every(c => c.tick === attacks[0] && c.type === 'true' && c.dmg.isAttack));
    assert.deepEqual(heals, [attacks[0], attacks[0]]);
    assert.equal(b.projectiles.list.length, 0);
    assert.equal(b.errorCount, 0);
  }
});

test('S2 loses its wind-up on stun, earlier modes keep ranged true damage', () => {
  for (const round of [11, 14]) {
    const { b, u, spawn, start, step, attacks } = field({ round });
    spawn();
    start();
    step(58);
    u.atkCd = 0;
    step();
    assert.ok(u.swing);
    if (round === 11) b.applyStatus(u, 'stun', { duration: 1 });
    step(u.swing?.wind ?? 24);
    assert.equal(attacks.length, round === 11 ? 0 : 1);
    assert.equal(b.projectiles.list.length, 0);
    assert.equal(b.errorCount, 0);
  }
});

test('S2Attack locks its full set separately from the five stack cap and never adds a late arrival', () => {
  for (const count of [0, 1, 6]) {
    const { u, spawn, start, hits, step, bonus } = field();
    const initial = Array.from({ length: count }, () => spawn());
    start();
    const next = spawn();
    step(36);
    assert.equal(bonus(), Math.min(count, 5) * 0.2);
    assert.deepEqual(hits.map(c => c.target.id), initial.map(t => t.id));
    assert.ok(hits.every(h => Math.abs(h.amount - u.s.atk * 1.55) < 1e-6));
    assert.ok(!next.findBuff('amiya3:s2'));
  }
});

test('the opening selects after a lead and drops invalid or replaced targets without a refill', () => {
  const { b, u, spawn, start, step, hits } = field();
  u.skill.spec = { ...u.skill.spec, windup: 0.15 };
  const replaced = spawn(), hidden = spawn();
  start();
  const valid = spawn();
  step(7);
  assert.equal(u.skill.opening.targets.length, 3);
  replaced.deploySeq++;
  b.addBuff(hidden, { key: 'gone', flags: { untargetable: true } });
  spawn();
  step(36);
  assert.deepEqual(hits.map(c => c.target.id), [valid.id]);
  assert.equal(b.errorCount, 0);
});

test('outside regulation the opening still scans at impact', () => {
  const { start, spawn, step, hits } = field({ round: 14 });
  start();
  const late = spawn();
  step(36);
  assert.deepEqual(hits.map(c => c.target.id), [late.id]);
});

test('S2Attack applies slow and attack speed reduction before damage, including a fully absorbed hit', () => {
  for (const grade of ['a', 'b']) {
    const { b, spawn, start, step } = field({ grade });
    const e = spawn(), guard = spawn();
    b.addBuff(guard, { key: 'guard', shieldHits: 1 });
    const log = [];
    b.on('damaged', ({ target, amount }) => {
      const deb = target.findBuff('amiya3:s2');
      log.push([target.id, deb?.duration, deb?.mods.aspd, !!target.findBuff('slow'), amount > 0]);
    });
    start();
    assert.ok(!e.findBuff('amiya3:s2'));
    step(36);
    const seconds = grade === 'a' ? 6 : 7;
    assert.deepEqual(log, [[e.id, seconds, -60, true, true], [guard.id, seconds, -60, true, false]]);
    assert.equal(b.errorCount, 0);
  }
});

test('S2Attack does not attach to a replacement during lethal damage or after interruption', () => {
  for (const stop of [false, true]) {
    const { b, u, spawn, start, step, hits } = field();
    const e = spawn();
    e.hp = 1;
    b.on('damaged', ({ target }) => {
      target.deploySeq++;
      target.buffs = [];
      target.markDirty();
      target.hp = target.s.maxHp;
    });
    start();
    if (stop) { u.skill.stop(); u.atkCd = 999; }
    step(36);
    assert.equal(hits.length, stop ? 0 : 1);
    assert.ok(!e.findBuff('amiya3:s2') && !e.findBuff('slow'));
    assert.equal(b.errorCount, 0);
  }
});
