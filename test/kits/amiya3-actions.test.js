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
  assert.equal(hits.length, 2);
  assert.equal(hits.find(c => c.target === guard).amount, 0);
  const hit = hits.find(c => c.target === next);
  assert.ok(Math.abs(hit.amount - u.s.atk * 1.55) < 1e-6);
  assert.ok(next.findBuff('amiya3:s2') && next.findBuff('slow'));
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
