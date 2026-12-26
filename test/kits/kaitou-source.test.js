import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { performAttack } from '../../server/sim/ai.js';
import { FIXED_STEP } from '../../server/sim/constants.js';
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
  const target = (burst = true, col = 5) => {
    const e = h.spawn('enemy_1046_agent', { pos: [10, col], mods: { speedMul: 0, hpMul: 100 } });
    if (burst) {
      b.dealElementDamage({ source: null, target: e, amount: 2000, element: 'apoptosis' });
      assert.ok(e.findBuff('apoptosisBurst'));
    }
    return e;
  };
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, u, sk, starts, attacks, hits, bursts, target, check };
}

test('neither Kaitou skill can add elemental damage to ordinary shots already in flight', () => {
  for (const grade of ['a', 'b']) for (const skillIndex of [0, 1]) for (const start of [2, 3, 4, 5, 6]) {
    const h = field({ grade, skillIndex });
    // Hold the selector until the desired release boundary, independent of empty polls.
    h.u.atkCd = start * h.b.dt;
    h.step(start);
    h.target();
    h.step();
    assert.equal(h.u.swing.at, start + 19);
    h.step(24 - start);
    h.sk.gainSp(h.sk.spCost, 'test');
    h.step(9);
    // Vary arrival around the cast at 27 and the following mode switch.
    assert.deepEqual(h.starts, [27]);
    assert.deepEqual(h.attacks, [[start + 19, false]]);
    assert.deepEqual(h.hits.filter(c => c.dmg.isAttack).map(c => [c.tick, c.dmg.isSkill]), [[start + 26, false]]);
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
    h.step(8);
    assert.equal(h.hits.filter(c => c.dmg.isAttack && c.dmg.isSkill).length, 2);
    assert.equal(h.bursts.length, 1);
    assert.equal(h.bursts[0][1], b.id);
    assert.equal(h.bursts[0][2], h.u.s.atk * (grade === 'a' ? 0.5 : 0.6));
    h.check();
  }
});

test('S1 keeps its normal attack classification and checks the burst at impact', () => {
  for (const grade of ['a', 'b']) for (const burst of [false, true]) {
    const h = field({ grade, skillIndex: 0 });
    const e = h.target(!burst);
    h.u.atkCd = 1;
    h.sk.gainSp(h.sk.spCost, 'test');
    assert.ok(h.runUntil(() => h.attacks.length > 0, 3));
    assert.deepEqual(h.starts, [21]);
    assert.ok(h.attacks[0][0] > h.starts[0]);
    assert.equal(h.attacks[0][1], false);
    assert.equal(h.b.projectiles.list.length, 1);
    if (burst) h.b.dealElementDamage({ source: null, target: e, element: 'apoptosis', amount: 2000 });
    else h.b.removeBuff(e, 'apoptosisBurst');
    assert.ok(h.runUntil(() => h.hits.some(c => c.dmg.isAttack), 1));
    assert.equal(h.hits.find(c => c.dmg.isAttack).dmg.isSkill, false);
    assert.equal(h.bursts.length, burst ? 1 : 0);
    if (burst) assert.equal(h.bursts[0][2], h.u.s.atk * (grade === 'a' ? 0.3 : 0.4));
    h.check();
  }
});

test('forced attacks use their launch mode, while item riders and unrelated skill damage do not', () => {
  for (const skillIndex of [0, 1]) {
    const h = field({ skillIndex, items: ['chess_item_3_14_e_a'] });
    const e = h.target();
    h.step(24);
    assert.ok(h.b.forceAttack(h.u, [e]));
    h.sk.gainSp(h.sk.spCost, 'test');
    h.step(5);
    assert.deepEqual(h.starts, [27]);
    assert.ok(h.b.forceAttack(h.u, [e]));
    if (skillIndex === 0) performAttack(h.b, h.u, { ...h.u.profile }, [e]);
    h.b.dealDamage({ source: h.u, target: e, type: 'arts', amount: 100, isAttack: true, isSkill: true, attackType: 'ADDITION' });
    h.step(8);
    assert.deepEqual(h.bursts.map(([tick]) => tick), [36]);
    const riders = h.hits.filter(c => c.dmg.tags.includes('item'));
    assert.ok(riders.length > 0);
    assert.ok(riders.every(c => !c.dmg.tags.some(tag => tag.startsWith('kaitou:s'))));
    h.sk.stop();
    assert.ok(h.b.forceAttack(h.u, [e]));
    h.step(8);
    assert.equal(h.bursts.length, 1);
    h.check();
  }
});

test('lost targets fizzle and ending the skill prevents a launched shot from adding damage', () => {
  for (const skillIndex of [0, 1]) for (const action of ['kill', 'stop', 'retreat']) {
    const h = field({ skillIndex });
    const e = h.target();
    h.u.atkCd = 1;
    h.sk.gainSp(h.sk.spCost, 'test');
    assert.ok(h.runUntil(() => h.attacks.length > 0, 3));
    assert.equal(h.sk.active, true);
    h.hits.length = 0;
    if (action === 'kill') h.b.kill(e);
    if (action === 'stop') h.sk.stop();
    if (action === 'retreat') {
      h.b.retreat(h.u);
      assert.ok(h.b.redeploy(h.u));
    }
    h.step(8);
    assert.equal(h.hits.filter(c => c.dmg.isAttack).length, action === 'kill' ? 0 : 1);
    assert.equal(h.b.projectiles.list.length, 0);
    assert.deepEqual(h.bursts, []);
    h.check();
  }
});

test('an in-flight S1 attack checks the current skill of its original deployment', () => {
  const h = field({ skillIndex: 0 });
  const e = h.target();
  h.u.atkCd = 1;
  h.sk.gainSp(h.sk.spCost, 'test');
  h.step(24);
  assert.ok(h.b.forceAttack(h.u, [e]));
  const life = h.u._lifeSeq;
  h.sk.stop();
  assert.ok(h.sk.activate('test', { free: true }));
  assert.equal(h.u._lifeSeq, life);
  h.step(8);
  assert.equal(h.bursts.length, 1);
  h.check();
});

test('ending S1 does not let a pending attack bypass ordinary control on its release step', () => {
  for (const status of ['stun', 'freeze']) for (const stop of [false, true]) {
    const h = field({ skillIndex: 0 });
    const first = h.target();
    h.u.atkCd = 1;
    h.sk.gainSp(h.sk.spCost, 'test');
    h.step(22);
    if (!stop) {
      h.b.kill(first);
      assert.ok(h.runUntil(() => h.sk.timeLeft <= 15.1 * h.b.dt, 30));
      h.target();
    }
    assert.ok(h.runUntil(() => h.u.swing && h.sk.active, 2));
    const due = h.u.swing.at;
    if (stop) h.sk.stop();
    h.step(due - h.b.tickCount);
    assert.equal(h.sk.active, false);
    assert.ok(h.b.applyStatus(h.u, status, { duration: FIXED_STEP }));
    h.step();
    assert.deepEqual(h.attacks, []);
    assert.equal(h.b.projectiles.list.length, 0);
    h.check();
  }
});

test('entering S1 in an attack callback cannot upgrade a pending or immediate ordinary shot', () => {
  for (const forced of [false, true]) {
    const h = field({ skillIndex: 0 });
    const e = h.target();
    h.b.on('beforeAttack', ({ attacker }) => {
      if (attacker === h.u) h.sk.activate('test', { free: true });
    });
    if (forced) assert.ok(h.b.forceAttack(h.u, [e]));
    assert.ok(h.runUntil(() => h.hits.some(c => c.dmg.isAttack), 1));
    assert.equal(h.sk.active, true);
    assert.deepEqual(h.bursts, []);
    h.check();
  }
});

test('a projectile from an earlier deployment cannot borrow the new deployment’s skill', () => {
  for (const grade of ['a', 'b']) for (const skillIndex of [0, 1]) {
    // Gavial revives the caster. The ration and allies sharing a bond refill her SP.
    const piece = (uid, id, row, col) => ({ uid, kind: 'chess', chessId: 'chess_char_' + id, row, col });
    const units = [
      { ...piece(1, '2_01_' + grade, 10, 3), skillIndex, items: ['chess_item_3_04_e_b'] },
      piece(2, '1_07_a', 9, 6), piece(3, '1_19_a', 11, 7), piece(4, '2_05_a', 11, 8), piece(5, '3_01_a', 12, 8),
    ];
    if (skillIndex === 0) units.push(piece(6, '1_19_a', 11, 3));
    const h = field({ skillIndex, players: [{
      playerId: 'p1', seat: 0, side: 'L', units, bonds: {}, bandId: 'band_survive',
      commandMarks: [{ id: 10, uid: 1, tag: 'eff_band12' }],
    }] });
    h.step(20);
    // Keep the bolt in flight across the next successful scan.
    const e = h.target(true, 6);
    assert.ok(h.runUntil(() => h.attacks.length > 0, 1));
    assert.deepEqual(h.starts, [21]);
    assert.equal(h.attacks[0][1], skillIndex === 1);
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

test('a move without leaving the field preserves the source of a launched skill projectile', () => {
  for (const skillIndex of [0, 1]) {
    const h = field({ skillIndex });
    h.target();
    h.u.atkCd = 1;
    h.sk.gainSp(h.sk.spCost, 'test');
    assert.ok(h.runUntil(() => h.attacks.length > 0, 3));
    assert.equal(h.sk.active, true);
    const life = h.u._lifeSeq;
    assert.ok(h.b.relocate(h.u, 11, 3));
    assert.equal(h.u._lifeSeq, life);
    h.step(8);
    assert.equal(h.bursts.length, 1);
    h.check();
  }
});

test('the skill must still be active at impact on either side of its natural end', () => {
  for (const grade of ['a', 'b']) for (const skillIndex of [0, 1]) for (const stepsLeft of [7, 8, 9]) {
    const h = field({ grade, skillIndex });
    const first = h.target();
    h.sk.gainSp(h.sk.spCost, 'test');
    h.step(22);
    assert.equal(h.sk.active, true);
    h.b.kill(first);
    // Condition on the remaining time. The duration clock is independent of the shot source.
    const threshold = stepsLeft / 30;
    assert.ok(h.runUntil(() => h.sk.timeLeft <= threshold, 36));
    const e = h.target();
    assert.ok(h.b.forceAttack(h.u, [e]));
    h.step(8);
    assert.equal(h.sk.active, stepsLeft > 8);
    assert.equal(h.bursts.length, stepsLeft > 8 ? 1 : 0);
    h.check();
  }
});

test('other release or mode rules retain their handling of ordinary in-flight shots', () => {
  for (const skillIndex of [0, 1]) for (const opts of [{ version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }, { round: 14 }]) {
    const h = field({ skillIndex, ...opts });
    const e = h.target();
    assert.ok(h.b.forceAttack(h.u, [e]));
    h.sk.gainSp(h.sk.spCost, 'test');
    assert.ok(h.sk.activate('test'));
    h.step(8);
    assert.equal(h.bursts.length, 1);
    h.check();
  }
});

test('only a new lifetime makes an ordinary or skill bolt use the original attack cache', () => {
  for (const grade of ['a', 'b']) for (const skillIndex of [0, 1]) for (const active of [false, true]) {
    for (const change of ['new+', 'new-', 'live', 'move', 'stop', 'stun', 'kill']) {
      const h = field({ grade, skillIndex });
      const { b, u, sk } = h;
      const e = h.target(false);
      if (active) {
        u.atkCd = 1;
        sk.gainSp(sk.spCost, 'test');
      }
      assert.ok(h.runUntil(() => h.attacks.length > 0, 3));
      assert.equal(sk.active, active);
      const launch = u.s.atk, life = u._lifeSeq;
      const replaced = change.startsWith('new');
      if (replaced) {
        b.retreat(u);
        assert.ok(b.redeploy(u));
        assert.notEqual(u._lifeSeq, life);
        assert.ok(sk.activate('test', { free: true }));
      } else if (change === 'move') assert.ok(b.relocate(u, 11, 3));
      else if (change === 'stop' && active) sk.stop();
      else if (change === 'stun') assert.ok(b.applyStatus(u, 'stun', { duration: 1 }));
      else if (change === 'kill') b.kill(e);
      if (!replaced) assert.equal(u._lifeSeq, life);
      b.addBuff(u, { key: 'test:atk', mods: { atkFinal: change === 'new-' ? -100 : 100 } });
      if (change === 'kill') {
        h.step(10);
        assert.deepEqual(h.hits, []);
      } else {
        assert.ok(h.runUntil(() => h.hits.some(c => c.dmg.isAttack), 1));
        const hits = h.hits.filter(c => c.dmg.isAttack);
        assert.equal(hits.length, 1);
        assert.equal(hits[0].dmg.type, 'arts');
        assert.equal(u.s.atkScaleMul, 1);
        assert.notEqual(u.s.atk, launch);
        assert.equal(hits[0].dmg.amount, replaced ? launch : u.s.atk);
        if (replaced) assert.ok(!h.hits.some(c => c.dmg.tags.includes('kaitou:apop')));
      }
      h.check();
    }
  }
});
test('Kaitou ordinary, S1 and S2 bolts follow their targets at ten tiles per second', () => {
  for (const grade of ['a', 'b']) for (const skillIndex of [0, 1]) for (const active of [false, true]) {
    const h = field({ grade, skillIndex });
    const target = h.target(false);
    const volley = active && skillIndex === 1;
    if (volley) h.target(false);
    if (active) {
      h.u.atkCd = 1;
      h.sk.gainSp(h.sk.spCost, 'test');
    }
    assert.ok(h.runUntil(() => h.attacks.length > 0, 3));
    assert.deepEqual(h.starts, active ? [21] : []);
    assert.equal(h.attacks[0][1], volley);
    const shots = h.b.projectiles.list;
    assert.equal(shots.length, volley ? 2 : 1);
    assert.ok(shots.every(p => p.x === 3 && p.age === 0 && p.speed === 10));
    h.step();
    assert.ok(shots.every(p => p.x === 3.3333330154418945 && p.y === 10));
    target.x = 3.3333330154418945;
    target.y = 11;
    h.step();
    const shot = shots.find(p => p.target === target);
    assert.deepEqual([shot.x, shot.y], [3.3333330154418945, 10.333333015441895]);
    if (volley) assert.equal(shots.find(p => p !== shot).x, 3.666666030883789);
    h.check();
  }
});
