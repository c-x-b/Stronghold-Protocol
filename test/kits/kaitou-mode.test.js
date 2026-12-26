import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { FIXED_STEP } from '../../server/sim/constants.js';
import { allyWindup, effectiveProfile } from '../../server/sim/ai.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

const grades = ['a', 'b'];

function field({ grade = 'a', skillIndex = 0, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const h = makeBattle({
    data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 6, stageId: 'act3autochess_m02',
    units: [{ uid: 1, chessId: 'chess_char_2_01_' + grade, row: 10, col: 3, skillIndex }],
    autoFinish: false, hooks: [], ...opts,
  });
  const { b, step } = h;
  b.start();
  const u = h.unit(1), sk = u.skill, base = u.s.atk, normal = allyWindup(b, u);
  const boosted = base * (grade === 'a' ? 1.6 : 1.8);
  const starts = [], ends = [], releases = [], impacts = [], buildup = [], burst = [];
  const read = () => [b.tickCount, u.s.atk, allyWindup(b, u), sk.spTotal];
  b.on('skillStart', ({ unit }) => { if (unit === u) starts.push(read()); });
  b.on('skillEnd', ({ unit, reason }) => { if (unit === u) ends.push([...read(), reason]); });
  b.on('attack', ({ attacker }) => { if (attacker === u) releases.push(b.tickCount); });
  b.on('damaged', ({ source, dmg, amount }) => {
    if (source !== u) return;
    if (dmg.isAttack) impacts.push([b.tickCount, amount]);
    if (dmg.tags.includes('kaitou:apop')) buildup.push([b.tickCount, amount]);
    if (dmg.tags.includes('kaitou:burst')) burst.push(b.tickCount);
  });
  const target = (col = 5) => h.spawn('enemy_1046_agent', { pos: [10, col], mods: { speedMul: 0, hpMul: 100 } });
  const until = (tick) => step(tick - b.tickCount);
  const charge = () => sk.gainSp(sk.spCost, 'test');
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, u, sk, base, boosted, normal, starts, ends, releases, impacts, buildup, burst, target, until, charge, check };
}

test('Kaitou S1 spends SP before changing the attack, animation and buildup listener', () => {
  for (const grade of grades) {
    const h = field({ grade });
    const { b, u, sk, base, normal, boosted, until } = h;
    const e = h.target();
    u.atkCd = 2;
    h.charge();
    until(19);
    // Old bolts hit in the object pass on both sides of the switch.
    for (let i = 0; i < 5; i++) {
      b.addProjectile({ from: u, to: { x: u.x + i + 0.5, y: u.y }, speed: 30, onHit: () => {
        b.dealDamage({ source: u, target: e, type: 'arts', amount: 100, isAttack: true });
      } });
    }
    until(22);
    assert.deepEqual(h.starts, [[21, base, normal, 0]]);
    assert.equal(sk.active, true);
    assert.equal(u.s.atk, base);
    assert.equal(allyWindup(b, u), normal);
    assert.ok(u.atkCd > 0);
    // Even if a restarting mode carries a distinct skill clip, it waits for mode attachment.
    u.def = { ...u.def, skillAnims: { ...(u.def.skillAnims || {}), 0: { clip: 'Skill_Loop', dur: 1.6, hit: 0.5 } } };
    assert.equal(allyWindup(b, u), normal);
    h.step();
    assert.deepEqual(h.buildup, []);
    assert.equal(u.s.atk, boosted);
    assert.notEqual(allyWindup(b, u), normal);
    assert.equal(u.atkCd, 0);
    assert.equal(sk.timeLeft, 20);
    h.step();
    assert.equal(sk.timeLeft, 20 - FIXED_STEP);
    h.step();
    assert.deepEqual(h.impacts.map(([t]) => t), [20, 21, 22, 23, 24]);
    assert.deepEqual(h.buildup, h.impacts.slice(3).map(([t, amount]) => [t, amount * 0.1]));
    h.check();
  }
});

test('a real ordinary bolt converts arts damage only if the listener is attached at impact', () => {
  for (const grade of grades) for (const offset of [-2, -1, 0, 1, 2]) {
    const h = field({ grade });
    h.until(3 + offset);
    h.target();
    h.until(25);
    h.charge();
    h.until(33);
    assert.equal(h.starts[0][0], 27);
    assert.equal(h.impacts.length, 1);
    const [tick, damage] = h.impacts[0];
    assert.equal(h.releases.length, 1);
    assert.deepEqual(h.buildup, tick >= 29 ? [[tick, damage * 0.1]] : []);
    assert.deepEqual(h.burst, []);
    h.check();
  }
});

test('a normal release before attachment survives, a pending one is cancelled on attachment', () => {
  for (const skillIndex of [0, 1]) for (const start of [1, 2, 3, 4]) {
    const h = field({ skillIndex });
    h.u.atkCd = start * h.b.dt; // isolate the requested swing start from empty searches
    h.until(start);
    h.target();
    h.step();
    const due = h.u.swing.at;
    assert.equal(due, start + 19);
    h.until(20);
    h.charge();
    h.until(22);
    assert.equal(allyWindup(h.b, h.u), h.normal);
    h.until(23);
    assert.equal(h.u.swing, null);
    h.until(33);
    assert.deepEqual(h.releases, due <= 22 ? [due] : []);
    assert.equal(h.impacts.length, h.releases.length);
    assert.equal(h.buildup.length, skillIndex ? 0 : h.releases.length);
    h.check();
  }
});

test('the listener, its attack buff and the original bolt all see the same natural end', () => {
  for (const grade of grades) {
    const h = field({ grade });
    const { u, sk, b, until } = h;
    const e = h.target();
    u.atkCd = 2;
    h.charge();
    until(23);
    // Hold normal attacks and isolate releases just before the end.
    u.atkCd = 25;
    until(615);
    for (let i = 0; i < 3; i++) {
      assert.ok(b.forceAttack(u, [e]));
      h.step();
    }
    until(623);
    assert.equal(sk.active, true);
    assert.equal(u.s.atk, h.boosted);
    assert.equal(sk.timeLeft * 2 ** 32, 81920);
    assert.deepEqual(h.ends, []);
    h.step();
    assert.equal(sk.active, false);
    assert.deepEqual(h.ends, [[623, h.base, h.normal, 0, 'duration']]);
    h.step();
    assert.deepEqual(h.impacts.map(([tick]) => tick), [622, 623, 624]);
    assert.deepEqual(h.buildup, [[622, h.impacts[0][1] * 0.1]]);
    assert.ok(h.impacts[0][1] > h.impacts[1][1]);
    assert.equal(h.impacts[1][1], h.impacts[2][1]);
    h.check();
  }
});

test('an unloaded mode cannot release an old swing, including on its expiration step', () => {
  for (const grade of grades) for (const delta of [-1, 0, 1]) {
    const h = field({ grade });
    const e = h.target();
    h.u.atkCd = 2;
    h.charge();
    h.until(23);
    h.b.kill(e);
    const wind = allyWindup(h.b, h.u);
    h.until(623 + delta - wind);
    h.target();
    h.step();
    assert.equal(h.u.swing.at, 623 + delta);
    h.until(632);
    assert.deepEqual(h.releases, delta < 0 ? [622] : []);
    assert.equal(h.impacts.length, h.releases.length);
    assert.deepEqual(h.buildup, []);
    h.check();
  }
});

test('an actual second cast cannot reuse the previous listener or projectile mode before attachment', () => {
  for (const grade of grades) {
    const h = field({ grade });
    const { u, b, sk, until } = h;
    const first = h.target();
    h.charge();
    until(23);
    b.kill(first);
    until(626);
    const e = h.target();
    u.atkCd = 2;
    h.charge();
    for (const t of [627, 628, 629]) {
      until(t);
      assert.ok(b.forceAttack(u, [e]));
    }
    assert.deepEqual(h.starts.map(([t]) => t), [21, 627]);
    assert.equal(sk.timeLeft, 20);
    assert.equal(u.s.atk, h.boosted);
    b.dealElementDamage({ source: null, target: e, element: 'apoptosis', amount: 2000 });
    until(638);
    assert.deepEqual(h.burst, [636]);
    assert.deepEqual(h.impacts.map(([t]) => t), [634, 635, 636]);
    h.check();
  }
});

test('withdrawal, death, stop and a move before attachment respect the original lifetime', () => {
  for (const skillIndex of [0, 1]) for (const action of ['withdraw', 'die', 'stop', 'relocate', 'moveRedeploy', 'recast']) {
    const h = field({ skillIndex });
    const read = () => skillIndex ? h.u.s.aspd : h.u.s.atk;
    const base = read(), boosted = skillIndex ? base + 55 : h.boosted;
    const { b, u, sk } = h;
    u.atkCd = 2;
    h.target();
    h.charge();
    h.until(22);
    const life = u._lifeSeq;
    if (action === 'stop' || action === 'recast') sk.stop();
    else if (action === 'relocate' || action === 'moveRedeploy') assert.ok(b[action](u, 11, 3));
    else {
      if (action === 'die') b.kill(u);
      else b.retreat(u);
      assert.ok(b.redeploy(u));
      assert.notEqual(u._lifeSeq, life);
    }
    if (action === 'recast') assert.ok(sk.activate('test', { free: true }));
    h.step();
    const moved = action === 'relocate' || action === 'moveRedeploy';
    if (moved) assert.equal(u._lifeSeq, life);
    assert.equal(read(), moved ? boosted : base);
    if (action === 'stop') assert.ok(u.atkCd > 0);
    h.step();
    assert.equal(read(), moved || action === 'recast' ? boosted : base);
    h.check();
  }
});

test('no old attack can borrow the next lifetime’s listener', () => {
  for (const grade of grades) for (const active of [false, true]) {
    const h = field({ grade });
    const { b, u, sk } = h;
    const e = h.target();
    if (active) {
      u.atkCd = 2;
      h.charge();
      h.until(23);
    }
    assert.ok(b.forceAttack(u, [e]));
    const life = u._lifeSeq;
    b.retreat(u);
    assert.ok(b.redeploy(u));
    assert.notEqual(u._lifeSeq, life);
    assert.ok(sk.activate('test', { free: true }));
    h.step(8);
    assert.equal(h.impacts.length, 1);
    assert.deepEqual(h.buildup, []);
    assert.ok(b.forceAttack(u, [e]));
    h.step(8);
    assert.equal(h.buildup.length, 1);
    h.check();
  }
});

test('ordinary control interrupts a pending attack without detaching S1 or freezing its lifetime', () => {
  for (const status of ['stun', 'freeze']) {
    const h = field();
    h.u.atkCd = 2;
    h.target();
    h.charge();
    assert.ok(h.runUntil(() => h.u.swing && h.sk.active, 2));
    h.until(h.u.swing.at);
    const remaining = h.sk.timeLeft;
    assert.ok(h.b.applyStatus(h.u, status, { duration: FIXED_STEP }));
    h.step();
    assert.deepEqual(h.releases, []);
    assert.equal(h.u.swing, null);
    assert.equal(h.u.s.atk, h.boosted);
    assert.equal(h.sk.timeLeft, remaining - FIXED_STEP);
    h.check();
  }
});

test('S2 attaches its speed and two-target attack after the object pass and expires on the fixed clock', () => {
  for (const grade of grades) {
    const h = field({ grade, skillIndex: 1 });
    const { b, u, sk, normal, until } = h;
    const aspd = u.s.aspd, duration = grade === 'a' ? 30 : 35;
    const end = grade === 'a' ? 923 : 1073;
    const mode = () => [u.s.aspd, effectiveProfile(u).maxTargets || 1];
    const ordinary = [aspd, 1], active = [aspd + (grade === 'a' ? 55 : 75), 2];
    h.target();
    h.target();
    u.atkCd = 2;
    h.charge();
    until(20);
    const seen = [];
    for (let i = 0; i < 3; i++) {
      b.addProjectile({ from: u, to: { x: u.x + i + 0.5, y: u.y }, speed: 30, onHit: () => {
        seen.push([b.tickCount, ...mode(), allyWindup(b, u)]);
      } });
    }
    until(23);
    assert.deepEqual(h.starts, [[21, h.base, normal, 0]]);
    assert.deepEqual(seen, [[21, ...ordinary, normal], [22, ...ordinary, normal]]);
    assert.deepEqual(mode(), active);
    assert.equal(sk.timeLeft, duration);
    h.step();
    assert.deepEqual(seen[2].slice(0, 3), [23, ...active]);
    assert.equal(sk.timeLeft, duration - FIXED_STEP);
    assert.equal(u.swing.targets.length, 2);
    until(end);
    assert.deepEqual(mode(), active);
    h.step();
    assert.deepEqual(h.ends.map(e => e[0]), [end]);
    assert.deepEqual(mode(), ordinary);
    h.step();
    assert.deepEqual(mode(), ordinary);
    h.check();
  }
});

test('other releases, modes, and boss rounds retain their original application step', () => {
  for (const skillIndex of [0, 1]) for (const opts of [{ version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }, { round: 14 }]) {
    const h = field({ ...opts, skillIndex });
    h.target();
    h.charge();
    assert.ok(h.sk.activate('test'));
    assert.equal(h.u.s.atk, skillIndex ? h.base : h.boosted);
    if (skillIndex) assert.equal(h.sk.targetingOverride().maxTargets, 2);
    h.check();
  }
});

test('a lost normal lock cannot start a new swing on the unload step', () => {
  for (const action of ['remove', 'replace', 'move', 'hide']) {
    const h = field();
    h.until(9);
    const original = h.target();
    h.charge();
    h.until(22);
    assert.equal(h.u.swing.targets[0], original);
    h.step();
    assert.equal(h.u.swing, null);
    if (action === 'remove') h.b.kill(original);
    if (action === 'replace') original.deploySeq++;
    if (action === 'hide') original.hidden = true;
    if (action !== 'remove') original.x = 12;
    h.u.atkCd = 1; // exclude a pre-move commitment to the first target
    h.until(623 - h.normal);
    h.target();
    h.until(623);
    const old = h.u.swing;
    assert.equal(old.at, 623);
    h.step();
    assert.notEqual(h.u.swing, old);
    assert.deepEqual(h.releases, []);
    if (action === 'remove' || action === 'replace') assert.equal(h.u.swing, null);
    // Range and visibility do not invalidate a cached reference. The next
    // successful acquisition still depends on the normal selector.
    else assert.notEqual(h.sk._attackWaitTick, 623);
    assert.ok(h.runUntil(() => h.releases.length > 0, 1));
    assert.equal(h.releases.length, 1);
    h.check();
  }
});

test('an interruption from an old projectile before attachment does not reset the ordinary swing', () => {
  const h = field();
  const { u, b, sk } = h;
  h.until(9);
  h.target();
  h.step();
  const old = u.swing;
  h.charge();
  h.until(21);
  b.addProjectile({ from: u, to: { x: u.x, y: u.y }, onHit: () => sk.stop() });
  h.step(2);
  assert.equal(sk.active, false);
  assert.equal(u.swing, old);
  assert.equal(u.s.atk, h.base);
  h.until(old.at + 1);
  assert.deepEqual(h.releases, [old.at]);
  h.check();
});

test('a same-life recast is affecting before its damage listener or new attack attaches', () => {
  for (const burst of [false, true]) {
    const h = field();
    const { u, b, sk } = h;
    u.atkCd = 2;
    const e = h.target();
    if (burst) b.dealElementDamage({ source: null, target: e, element: 'apoptosis', amount: 2000 });
    h.charge();
    h.until(23);
    assert.ok(b.forceAttack(u, [e]));
    h.step(7);
    sk.stop();
    assert.ok(sk.activate('test', { free: true }));
    h.step();
    assert.deepEqual(h.burst, burst ? [30] : []);
    assert.deepEqual(h.buildup, []);
    assert.equal(h.impacts.length, 1);
    assert.equal(sk.active, true);
    h.check();
  }
});

test('control observed during the switch never grants an extra attack when the status expires', () => {
  for (const status of ['stun', 'freeze']) for (const withSwing of [false, true]) {
    const h = field();
    if (!withSwing) h.u.atkCd = 2;
    h.until(3);
    h.target();
    h.charge();
    h.until(22);
    if (withSwing) assert.equal(h.u.swing.at, 22);
    assert.ok(h.b.applyStatus(h.u, status, { duration: FIXED_STEP }));
    h.step();
    assert.deepEqual(h.releases, []);
    assert.equal(h.u.findBuff(status), null);
    h.step();
    assert.equal(h.u.swing, null);
    assert.deepEqual(h.releases, []);
    h.check();
  }
});

test('an emitted skill bolt keeps flying when an attack callback stops the skill', () => {
  const h = field();
  const { b, u, sk } = h;
  u.atkCd = 2;
  h.target();
  h.charge();
  b.on('attack', ({ attacker }) => { if (attacker === u) sk.stop(); });
  assert.ok(h.runUntil(() => h.releases.length > 0, 2));
  assert.equal(sk.active, false);
  assert.equal(b.projectiles.list.length, 1);
  h.step(8);
  assert.equal(h.impacts.length, 1);
  assert.deepEqual(h.buildup, []);
  assert.deepEqual(h.burst, []);
  h.check();
});
