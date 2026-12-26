import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { swingPlan } from '../../server/sim/attackClock.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ version = 'act3autochess@V3_1_1', active = false, gold = false, skillIndex = 2, aspd = 0, ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const chessId = gold ? 'chess_char_6_07_b' : 'chess_char_6_07_a';
  const h = makeBattle({ data: new DataSource(data), modeId: 'mode_multi_abyss', round: 8, autoFinish: false,
    units: [{ uid: 1, chessId, skillIndex, row: 10, col: 4, dir: 'RIGHT' }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.skill.opReadyAt = Infinity;
  if (aspd) b.addBuff(u, { key: 'speed', mods: { aspd } });
  const cast = () => assert.ok(u.skill.activate('test', { free: true }));
  if (active) cast();
  const hits = [], attacks = [];
  b.on('damaged', ({ source, target, dmg }) => {
    if (source === u) hits.push([b.tickCount, target.id, dmg.type]);
  });
  b.on('attack', ({ attacker }) => { if (attacker === u) attacks.push(b.tickCount); });
  const enemy = (col, id = 'enemy_1046_agent') => h.spawn(id, { pos: [10, col], mods: { speedMul: 0, hpMul: 100 } });
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, u, enemy, hits, attacks, cast, check };
}

test('Attack_1 and S3 resolve both neural effects and the main damage on the strike', () => {
  for (const active of [false, true]) for (const col of [5, 6]) {
    const { u, b, enemy, step, hits, attacks, check } = field({ active, gold: col === 6 });
    const target = enemy(col), other = enemy(col + 1);
    const wind = active ? 6 : 16;
    step(wind);
    assert.equal(u.swing.at, wind);
    assert.deepEqual(hits, []);
    step();
    assert.deepEqual(attacks, [wind]);
    assert.deepEqual(hits, [[wind, target.id, 'element'], [wind, other.id, 'element'], [wind, target.id, 'arts']]);
    assert.equal(b.projectiles.list.length, 0);
    check();
  }
});

test('S3 uses a fixed delay without scaling the idle loop to the interval', () => {
  for (const [aspd, cycle] of [[-50, 96], [100, 24], [500, 8]]) {
    const { u, enemy, step, attacks, check } = field({ active: true, aspd });
    enemy(5);
    step();
    assert.equal(u.swing.at, 6);
    assert.equal(Math.round(u.atkCd * 30), cycle);
    step(cycle + 6);
    assert.deepEqual(attacks, [6, cycle + 6]);
    check();
  }
});

test('fixed waits clamp to the available duration and use the native clock', () => {
  for (const [frames, expected] of [[0.2, 1], [2.49, 2], [3.5, 4], [4.51, 5], [10, 6]]) {
    assert.equal(swingPlan({ dur: 1, fill: true, delay: 0.2 }, frames / 30).wind, expected);
  }
});

test('entering and leaving S3 each cancel the preceding ability before release', () => {
  for (const active of [false, true]) {
    const { u, enemy, step, cast, attacks, check } = field({ active });
    enemy(5);
    const before = active ? 6 : 16;
    step(before);
    if (active) u.skill.end('test');
    else cast();
    assert.equal(u.swing, null);
    step(active ? 16 : 6);
    assert.deepEqual(attacks, []);
    step();
    assert.deepEqual(attacks, [22]);
    check();
  }
});

test('unblocking preserves the target, replacement, Ember and interruption cancel the hit', () => {
  for (const action of ['unblock', 'change', 'ember', 'control', 'exit']) {
    const { b, u, enemy, step, attacks, check } = field({ active: true });
    const e = enemy(4, action === 'ember' ? 'enemy_1288_duskls' : undefined);
    b._checkBlock(e);
    step(6);
    assert.equal(e.blockedBy, u);
    if (action === 'unblock') {
      b._unblock(e);
      e.x = 11;
    } else if (action === 'change') e.deploySeq++;
    else if (action === 'ember') {
      b.dealDamage(null, e, { type: 'true', amount: 1e9 });
      assert.equal(e.form, 'husk');
    } else if (action === 'control') b.applyStatus(u, 'stun', { duration: 1 });
    else b.retreat(u);
    step();
    assert.deepEqual(attacks, action === 'unblock' ? [6] : []);
    check();
  }
});

test('other equipped skills, modes, rounds and versions retain the normal bolt', () => {
  for (const opts of [{ skillIndex: 0 }, { skillIndex: 1 }, { modeId: 'mode_multi_normal' }, { round: 14 },
    { version: 'act3autochess@V3_1', units: [{ uid: 1, chessId: 'chess_char_6_07_a', skillIndex: 2, row: 10, col: 4 }] }]) {
    const { u, check } = field(opts);
    assert.equal(u.def.charId, 'char_1042_phatm2');
    assert.equal(u.profile.projectile, 'bolt');
    assert.equal(u.profile.interruptOnSkillEnd, undefined);
    check();
  }
});
