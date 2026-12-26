import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', pair = false, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 11, autoFinish: false, hooks: [],
    units: (pair ? [1, 2] : [1]).map(uid => ({ uid, chessId: 'chess_char_4_17_' + grade,
      skillIndex: 0, row: 9 + uid, col: 3, dir: 'RIGHT' })), ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  for (const op of b.allyUnits) op.atkCd = 999;
  const spawn = (col = 6) => h.spawn('enemy_1046_agent', { pos: [10, col], mods: { speedMul: 0, hpMul: 100, defMul: 0 } });
  const hits = [], log = [];
  b.on('statusApplied', c => { if (c.source === u && c.status === 'stun') log.push(['stun', c.target.id, c.duration]); });
  b.on('hit', c => {
    if (c.source !== u) return;
    log.push(['hit', c.target.id, c.target.hasBuff('stun')]);
    hits.push(c);
  }, { priority: 100 });
  const launch = () => {
    b._buildEnemyIndex();
    assert.ok(u.skill.activate('test', { free: true }));
    assert.ok(h.runUntil(() => b.projectiles.list.some(p => p.source === u), 1));
    return b.projectiles.list.find(p => p.source === u);
  };
  const land = () => {
    assert.ok(h.runUntil(() => !b.projectiles.list.some(p => p.source === u), 1));
    assert.equal(b.errorCount, 0);
  };
  return { ...h, u, spawn, hits, log, launch, land };
}

test('Red Heart stuns the primary and flying splash victim immediately before their respective hits', () => {
  for (const [grade, seconds, scale] of [['a', 1.8, 2.7], ['b', 2.1, 3.1]]) {
    const { u, hits, log, spawn, launch, land } = field({ grade });
    const main = spawn(), other = spawn(6.7);
    other.motion = 'FLY';
    const p = launch();
    assert.equal(p.target, main);
    assert.equal(p.speed, 8);
    assert.deepEqual(log, []);
    land();
    assert.deepEqual(log, [main, other].flatMap(t => [['stun', t.id, seconds], ['hit', t.id, true]]));
    for (const c of hits) {
      assert.equal(c.dmg.mul, 1.21);
      assert.ok(Math.abs(c.dmg.amount - u.s.atk * scale) < 1e-6);
    }
  }
});

test('a lethal grenade uses one aura even with two Ws and an existing stun', () => {
  const { b, spawn, hits, launch, land } = field({ pair: true });
  const e = spawn();
  b.applyStatus(e, 'stun', { duration: 5 });
  e.hp = 1;
  launch();
  land();
  assert.equal(hits.length, 1);
  assert.equal(hits[0].dmg.mul, 1.21);
  assert.ok(!e.alive);
});

test('an immune victim takes the hit, a splash outside the aura takes the stun without amplification', () => {
  const { spawn, hits, launch, land } = field();
  const e = spawn(7), out = spawn(8);
  e.def = { ...e.def, immune: new Set(['stun']) };
  launch();
  land();
  assert.ok(!e.hasBuff('stun') && out.hasBuff('stun'));
  assert.deepEqual(hits.map(c => c.dmg.mul), [1, 1]);
});

test('a lost target life leaves an explosion at the old spot, and an interruption before release leaves none', () => {
  const { spawn, hits, launch, land } = field();
  const e = spawn(), near = spawn(6.7);
  launch();
  e.deploySeq++;
  e.x = 9;
  land();
  assert.ok(!e.hasBuff('stun'));
  assert.deepEqual(hits.map(c => c.target.id), [near.id]);
  const h = field();
  h.spawn();
  h.b._buildEnemyIndex();
  assert.ok(h.u.skill.activate('test', { free: true }));
  h.step(5);
  h.u.skill.stop();
  h.step(30);
  assert.deepEqual(h.log, []);
  assert.equal(h.b.errorCount, 0);
});

test('ordinary shots never stun, while older rules still apply the grenade stun after damage', () => {
  const h = field();
  const e = h.spawn();
  assert.ok(h.b.forceAttack(h.u, [e]));
  h.land();
  assert.deepEqual(h.log, [['hit', e.id, false]]);
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const { spawn, hits, log, launch, land } = field(opts);
    const t = spawn();
    launch();
    land();
    assert.deepEqual(log, [['hit', t.id, false], ['stun', t.id, 1.8]]);
    assert.equal(hits[0].dmg.mul, 1);
  }
});

test('a status callback cannot carry the grenade damage into a replacement life', () => {
  const { b, spawn, hits, launch, land } = field();
  const main = spawn(), other = spawn(6.7);
  b.on('statusApplied', c => { if (c.status === 'stun') c.target.deploySeq++; });
  launch();
  land();
  assert.ok(main.hasBuff('stun') && other.hasBuff('stun'));
  assert.deepEqual(hits, []);
});

test('Red Heart takes collider overlaps on arrival, including flying and rectangular bodies', () => {
  const { b, spawn, hits, launch, land } = field();
  const main = spawn();
  launch();
  const air = spawn(7.25), far = spawn(7.31), body = spawn(8), hidden = spawn(7);
  air.motion = 'FLY';
  body.hitArea = { w: 2, h: 1, dx: 0, dy: 0 };
  b.addBuff(hidden, { key: 'immune', flags: { untargetable: true } });
  land();
  assert.deepEqual(hits.map(c => c.target.id), [main.id, air.id, body.id]);
  assert.ok(!far.hasBuff('stun') && !hidden.hasBuff('stun'));
});

test('a lethal grenade cannot pick up new children or replacement lives during damage resolution', () => {
  const { b, spawn, hits, launch, land } = field();
  const main = spawn();
  main.hp = 1;
  launch();
  const moved = spawn(7), replaced = spawn(7), hidden = spawn(7);
  let child;
  b.on('death', ({ unit }) => {
    if (unit !== main) return;
    child = spawn(6);
    moved.x = 9;
    replaced.deploySeq++;
    b.addBuff(hidden, { key: 'immune', flags: { untargetable: true } });
  });
  land();
  assert.ok(child && !child.hasBuff('stun') && !replaced.hasBuff('stun') && !hidden.hasBuff('stun'));
  assert.deepEqual(hits.map(c => c.target.id), [main.id, moved.id]);
});

test('ordinary W shots and earlier wave grenades retain centre-based splash', () => {
  const h = field();
  const main = h.spawn();
  assert.ok(h.b.forceAttack(h.u, [main]));
  h.spawn(7.05);
  h.land();
  assert.deepEqual(h.hits.map(c => c.target.id), [main.id]);
  const older = field({ round: 14 });
  const first = older.spawn();
  older.launch();
  older.spawn(7.25);
  older.land();
  assert.deepEqual(older.hits.map(c => c.target.id), [first.id]);
});
