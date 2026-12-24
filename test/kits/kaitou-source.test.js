import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', skillIndex = 1, version = 'act3autochess@V3_1_1', items = [], ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const h = makeBattle({
    data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 6, stageId: 'act3autochess_m02',
    units: [{ uid: 1, chessId: 'chess_char_2_01_' + grade, row: 10, col: 3, skillIndex, items }],
    autoFinish: false, hooks: [], ...opts,
  });
  const { b } = h;
  b.start();
  const u = h.unit(1), sk = u.skill;
  assert.equal(sk.id, skillIndex === 1 ? 'skchr_kaitou_2' : 'skchr_kaitou_1');
  const attacks = [], hits = [], bursts = [], starts = [];
  b.on('skillStart', ({ unit }) => { if (unit === u) starts.push(b.tickCount); });
  b.on('attack', ({ attacker, isSkill }) => { if (attacker === u) attacks.push([b.tickCount, isSkill]); });
  b.on('damaged', ({ source, target, dmg }) => {
    if (source !== u) return;
    hits.push({ tick: b.tickCount, target, dmg });
    if (dmg.tags.includes('kaitou:burst')) bursts.push([b.tickCount, target.id, dmg.amount]);
  });
  const target = (burst = true) => {
    const e = h.spawn('enemy_1046_agent', { pos: [10, 5], mods: { speedMul: 0, hpMul: 100 } });
    if (burst) {
      b.dealElementDamage({ source: null, target: e, amount: 2000, element: 'apoptosis' });
      assert.ok(e.findBuff('apoptosisBurst'));
    }
    return e;
  };
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, u, sk, starts, attacks, hits, bursts, target, check };
}

test('Kaitou S2 cannot add elemental damage to ordinary shots already in flight', () => {
  for (const grade of ['a', 'b']) for (const start of [2, 3, 4, 5, 6]) {
    const h = field({ grade });
    h.step(start);
    h.target();
    h.step(25 - start);
    h.sk.gainSp(h.sk.spCost, 'test');
    h.step(6);
    // Vary arrival around the cast at 27 and the following mode switch.
    assert.deepEqual(h.starts, [27]);
    assert.deepEqual(h.attacks, [[start + 19, false]]);
    assert.deepEqual(h.hits.filter(c => c.dmg.isAttack).map(c => [c.tick, c.dmg.isSkill]), [[start + 24, false]]);
    assert.deepEqual(h.bursts, []);
    h.check();
  }
});

test('the S2 volley reads each living target’s burst at impact', () => {
  for (const grade of ['a', 'b']) {
    const h = field({ grade });
    const a = h.target(), b = h.target(false);
    h.sk.gainSp(h.sk.spCost, 'test');
    assert.ok(h.runUntil(() => h.attacks.some(([, skill]) => skill), 3));
    assert.equal(h.b.projectiles.list.filter(p => p.source === h.u).length, 2);
    h.b.removeBuff(a, 'apoptosisBurst');
    h.b.dealElementDamage({ source: null, target: b, element: 'apoptosis', amount: 2000 });
    h.step(6);
    assert.equal(h.hits.filter(c => c.dmg.isAttack && c.dmg.isSkill).length, 2);
    assert.equal(h.bursts.length, 1);
    assert.equal(h.bursts[0][1], b.id);
    assert.equal(h.bursts[0][2], h.u.s.atk * (grade === 'a' ? 0.5 : 0.6));
    h.check();
  }
});

test('forced attacks use their launch mode, while item riders and unrelated skill damage do not carry S2', () => {
  const h = field({ items: ['chess_item_3_14_e_a'] });
  const e = h.target();
  h.step(24);
  assert.ok(h.b.forceAttack(h.u, [e]));
  h.sk.gainSp(h.sk.spCost, 'test');
  h.step(5);
  assert.deepEqual(h.starts, [27]);
  assert.ok(h.b.forceAttack(h.u, [e]));
  h.b.dealDamage({ source: h.u, target: e, type: 'arts', amount: 100, isAttack: true, isSkill: true, attackType: 'ADDITION' });
  h.step(6);
  assert.deepEqual(h.bursts.map(([tick]) => tick), [34]);
  const riders = h.hits.filter(c => c.dmg.tags.includes('item'));
  assert.ok(riders.length > 0);
  assert.ok(riders.every(c => !c.dmg.tags.some(tag => tag.startsWith('kaitou:s2'))));
  h.sk.stop();
  assert.ok(h.b.forceAttack(h.u, [e]));
  h.step(6);
  assert.equal(h.bursts.length, 1);
  h.check();
});

test('lost targets fizzle and ending the skill prevents a launched S2 shot from adding damage', () => {
  for (const action of ['kill', 'stop', 'retreat']) {
    const h = field();
    const e = h.target();
    h.sk.gainSp(h.sk.spCost, 'test');
    assert.ok(h.runUntil(() => h.attacks.some(([, skill]) => skill), 3));
    h.hits.length = 0;
    if (action === 'kill') h.b.kill(e);
    if (action === 'stop') h.sk.stop();
    if (action === 'retreat') {
      h.b.retreat(h.u);
      assert.ok(h.b.redeploy(h.u));
    }
    h.step(6);
    assert.equal(h.hits.filter(c => c.dmg.isAttack).length, action === 'kill' ? 0 : 1);
    assert.equal(h.b.projectiles.list.length, 0);
    assert.deepEqual(h.bursts, []);
    h.check();
  }
});

test('a projectile from an earlier deployment cannot borrow the new deployment’s S2', () => {
  for (const grade of ['a', 'b']) {
    // Gavial revives the caster. The ration and four allies sharing a bond refill her SP.
    const piece = (uid, id, row, col) => ({ uid, kind: 'chess', chessId: 'chess_char_' + id, row, col });
    const units = [
      { ...piece(1, '2_01_' + grade, 10, 3), skillIndex: 1, items: ['chess_item_3_04_e_b'] },
      piece(2, '1_07_a', 9, 6), piece(3, '1_19_a', 11, 7), piece(4, '2_05_a', 11, 8), piece(5, '3_01_a', 12, 8),
    ];
    const h = field({ players: [{
      playerId: 'p1', seat: 0, side: 'L', units, bonds: {}, bandId: 'band_survive',
      commandMarks: [{ id: 10, uid: 1, tag: 'eff_band12' }],
    }] });
    h.step(20);
    const e = h.target();
    assert.ok(h.runUntil(() => h.attacks.some(([, skill]) => skill), 1));
    const life = h.u._lifeSeq;
    const old = h.b.projectiles.list.find(p => p.source === h.u);
    assert.ok(old);
    h.b.dealDamage({ source: e, target: h.u, type: 'true', amount: h.u.hp + 100 });
    assert.notEqual(h.u._lifeSeq, life);
    assert.equal(h.sk.ready, true);
    assert.ok(h.runUntil(() => h.starts.length === 2, 1));
    assert.ok(h.b.projectiles.list.includes(old));
    assert.ok(h.runUntil(() => h.hits.some(c => c.dmg.isAttack), 1));
    assert.deepEqual(h.bursts, []);
    assert.ok(h.runUntil(() => h.hits.filter(c => c.dmg.isAttack).length === 2, 2));
    assert.equal(h.bursts.length, 1);
    h.check();
  }
});

test('a move without leaving the field preserves the source of a launched S2 projectile', () => {
  const h = field();
  h.target();
  h.sk.gainSp(h.sk.spCost, 'test');
  assert.ok(h.runUntil(() => h.attacks.some(([, skill]) => skill), 3));
  const life = h.u._lifeSeq;
  assert.ok(h.b.relocate(h.u, 11, 3));
  assert.equal(h.u._lifeSeq, life);
  h.step(6);
  assert.equal(h.bursts.length, 1);
  h.check();
});

test('S2 must still be active at impact on either side of its natural end', () => {
  for (const grade of ['a', 'b']) for (const stepsLeft of [5, 6, 7]) {
    const h = field({ grade });
    const first = h.target();
    h.sk.gainSp(h.sk.spCost, 'test');
    h.step(22);
    assert.equal(h.sk.active, true);
    h.b.kill(first);
    // Condition on the remaining time. The duration clock is independent of the shot source.
    assert.ok(h.runUntil(() => h.sk.timeLeft <= (stepsLeft + 0.1) / 30, 36));
    const e = h.target();
    assert.ok(h.b.forceAttack(h.u, [e]));
    h.step(6);
    assert.equal(h.sk.active, stepsLeft > 6);
    assert.equal(h.bursts.length, stepsLeft > 6 ? 1 : 0);
    h.check();
  }
});

test('S1 and other release or mode rules retain their handling of ordinary in-flight shots', () => {
  for (const opts of [{ skillIndex: 0 }, { version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }, { round: 14 }]) {
    const h = field(opts);
    const e = h.target();
    assert.ok(h.b.forceAttack(h.u, [e]));
    h.sk.gainSp(h.sk.spCost, 'test');
    assert.ok(h.sk.activate('test'));
    h.step(6);
    assert.equal(h.bursts.length, 1);
    h.check();
  }
});
