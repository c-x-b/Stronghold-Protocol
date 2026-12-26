import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';
import { effectiveProfile, performAttack } from '../../server/sim/ai.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', mode = 0, version = 'act3autochess@V3_1_1', skillIndex = Math.max(0, mode - 1), ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 12, autoFinish: false, hooks: [],
    units: [{ uid: 1, chessId: 'chess_char_5_15_' + grade, skillIndex, row: 10, col: 4, dir: 'RIGHT' }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.skill.opReadyAt = Infinity;
  u.skill.setSpTotal(0);
  const spawn = (x = 7, hp = 20000) => h.spawn('enemy_test', { pos: [10, x], def: enemyRec({ hp, speed: 0, atk: 0 }) });
  const attacks = [], hits = [];
  b.on('attack', c => { if (c.attacker === u) attacks.push(b.tickCount); });
  b.on('damaged', ({ source, target, dmg }) => {
    if (source === u) hits.push([b.tickCount, target.id, dmg.tags?.includes('aftershock') ? 'shock' : dmg.type]);
  });
  if (mode) assert.ok(u.skill.activate('test', { free: true }));
  return { ...h, spawn, u, attacks, hits };
}

test('near and far Rosmontis projectiles arrive on the first effective update for normal and S1', () => {
  for (const grade of ['a', 'b']) for (const mode of [0, 1]) for (const x of [5, 9]) {
    const { b, u, spawn, attacks, hits } = field({ grade, mode });
    const e = spawn(x);
    performAttack(b, u, effectiveProfile(u), [e]);
    assert.equal(b.projectiles.list.length, 1);
    assert.deepEqual(hits, []);
    b.projectiles.update(1 / 30);
    assert.equal(b.projectiles.list.length, 0);
    assert.deepEqual(hits.map(x => x[2]), mode ? ['phys', 'arts'] : ['phys']);
    assert.equal(attacks.length, 1);
    assert.equal(b.errorCount, 0);
  }
});

test('a released shot survives retreat; a cancelled wind-up never creates one', () => {
  for (const early of [true, false]) {
    const { b, u, spawn, attacks, hits, step, runUntil } = field();
    spawn();
    if (early) { step(); assert.ok(u.swing); }
    else assert.ok(runUntil(() => attacks.length > 0, 1));
    assert.deepEqual(hits, []);
    b.retreat(u);
    step();
    assert.equal(hits.length, early ? 0 : 1);
    assert.equal(b.errorCount, 0);
  }
});

test('other boards and active S2/S3 retain their old projectile path', () => {
  for (const opts of [{ modeId: 'mode_multi_normal' }, { round: 14 }, { version: 'act3autochess@V3_1' }, { mode: 2 }, { mode: 3 }]) {
    const { b, u, spawn, hits } = field(opts);
    const e = spawn(7);
    if (opts.mode === 3) { e.blockedBy = u; u.blocking.push(e); }
    performAttack(b, u, effectiveProfile(u), [e]);
    const [shot] = b.projectiles.list;
    assert.ok(shot && !shot.attachToTarget, JSON.stringify(opts));
    b.projectiles.update(1 / 30);
    assert.deepEqual(hits, []);
    assert.equal(b.errorCount, 0);
  }
});

test('activating S2 cannot change a normal projectile already released', () => {
  const { b, u, spawn, hits } = field({ skillIndex: 1 });
  const e = spawn(7);
  spawn(8); // outside the ordinary splash but inside S2
  performAttack(b, u, effectiveProfile(u), [e]);
  assert.ok(u.skill.activate('test', { free: true }));
  b.projectiles.update(1 / 30);
  assert.deepEqual(hits.map(x => x[1]), [e.id]);
  assert.equal(b.errorCount, 0);
});
