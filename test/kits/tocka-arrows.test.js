import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { effectiveProfile, performAttack } from '../../server/sim/ai.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', skillIndex = 2, version = 'act3autochess@V3_1_1', items = [], ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const h = makeBattle({
    data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, autoFinish: false, hooks: [],
    units: [{ uid: 1, row: 10, col: 3, chessId: 'chess_char_5_25_' + grade, skillIndex, items }], ...opts,
  });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  const spawn = (distance = 3.05) => h.spawn('enemy_1046_agent',
    { pos: [10, 3 + distance], mods: { hpMul: 1000, speedMul: 0, defMul: 0 } });
  const hits = [], attacks = [];
  b.on('damaged', ({ source, target, amount, dmg }) => { if (source === u) hits.push({ target, amount, dmg }); });
  b.on('attack', ({ attacker, isSkill }) => { if (attacker === u) attacks.push(isSkill); });
  const shoot = (...targets) => performAttack(b, u, effectiveProfile(u), targets);
  const fly = (n = 1) => { for (let i = 0; i < n; i++) { b.tickCount++; b.projectiles.update(b.dt); } };
  return { ...h, u, spawn, hits, attacks, shoot, fly, shots: b.projectiles,
    check() { assert.equal(b.errorCount, 0); h.invariants(); } };
}

test('Tocka ordinary and snow arrows travel at ten and trigger their own burst on arrival', () => {
  for (const grade of ['a', 'b']) for (const snow of [false, true]) {
    const { b, u, spawn, hits, shoot, shots, fly, check } = field({ grade });
    const e = spawn(), other = spawn(3.15);
    b._buildEnemyIndex();
    if (snow) b.addBuff(u, { key: 'tocka:snow' });
    shoot(e);
    assert.equal(shots.list[0].speed, 10);
    assert.ok(!u.findBuff('tocka:snow'));
    assert.ok(u.skill.activate('test', { free: true }));
    fly(8);
    assert.equal(hits.length, 0);
    fly();
    assert.deepEqual(hits.map(c => c.target.id), snow ? [e.id, other.id] : [e.id]);
    assert.ok(hits.every(c => !c.dmg.isSkill));
    check();
  }
});

test('snow arrows overlap circular and rectangular colliders on arrival, including air targets', () => {
  for (const grade of ['a', 'b']) {
    const { u, b, spawn, hits, shoot, fly, check } = field({ grade });
    const main = spawn(2), edge = spawn(3.55), far = spawn(3.61), hidden = spawn(2.1);
    const large = spawn(4.45), beyond = spawn(4.55);
    edge.motion = 'FLY';
    large.hitArea = beyond.hitArea = { w: 2, h: 1, dx: 0, dy: 0 };
    b.addBuff(hidden, { key: 'hidden', flags: { untargetable: true } });
    b.addBuff(u, { key: 'tocka:snow' });
    shoot(main);
    fly(7);
    assert.deepEqual(hits.map(h => h.target.id), [main.id, edge.id, large.id]);
    for (const e of [main, edge, large]) assert.ok(e.hasBuff('weaken'));
    for (const e of [hidden, far, beyond]) assert.ok(!e.hasBuff('weaken'));
    check();
  }
});

test('snow arrows still reach nearby enemies when the trace target becomes unselectable', () => {
  for (const flag of ['untargetable', 'stealth']) {
    const { b, u, spawn, shoot, hits, fly, check } = field();
    const main = spawn(2), near = spawn(2.1);
    b.addBuff(u, { key: 'tocka:snow' });
    shoot(main);
    fly(2);
    b.addBuff(main, { key: flag, flags: { [flag]: true } });
    fly(5);
    assert.deepEqual(hits.map(h => h.target.id), [near.id]);
    assert.ok(!main.hasBuff('weaken') && !main.hasBuff('tocka:snow:' + u.id));
    assert.ok(near.hasBuff('weaken') && near.hasBuff('tocka:snow:' + u.id));
    check();
  }
});

test('a lethal snow impact snapshots nearby lives before damage and rechecks eligibility', () => {
  const { u, b, spawn, hits, shoot, fly, check } = field();
  const main = spawn(2), entered = spawn(4), replaced = spawn(2.2), hidden = spawn(2.3);
  let child;
  main.hp = 1;
  b.on('death', c => {
    if (c.unit !== main) return;
    child = spawn(2.1);
    replaced.deploySeq++;
    b.addBuff(hidden, { key: 'hidden', flags: { untargetable: true } });
  });
  b.addBuff(u, { key: 'tocka:snow' });
  shoot(main);
  fly(3);
  entered.x = main.x + 1;
  fly(4);
  assert.ok(child && !main.alive);
  assert.deepEqual(hits.map(h => h.target.id), [main.id, entered.id]);
  for (const e of [child, replaced, hidden]) assert.ok(!e.hasBuff('weaken') && !e.hasBuff('tocka:snow:' + u.id));
  check();
});

test('legacy Tocka snow splash retains its centre check', () => {
  const { u, b, spawn, hits, shoot, fly, check } = field({ round: 14 });
  const main = spawn(2), edge = spawn(3.55);
  b.addBuff(u, { key: 'tocka:snow' });
  shoot(main);
  fly(7);
  assert.deepEqual(hits.map(h => h.target.id), [main.id]);
  assert.ok(!edge.hasBuff('weaken'));
  check();
});

test('an armed arrow lands at the last tracked point after its target dies', () => {
  const { b, u, spawn, shoot, hits, fly, shots, check } = field();
  const main = spawn(2), near = spawn(5.55), far = spawn(5.61);
  b.addBuff(u, { key: 'tocka:snow' });
  shoot(main);
  fly(2);
  main.x += 2;
  fly();
  b.kill(main);
  main.x -= 2;
  fly(8);
  assert.equal(hits.length, 0);
  assert.ok(shots.list[0].regularTrace);
  fly();
  assert.equal(shots.list.length, 0);
  assert.deepEqual(hits.map(h => h.target.id), [near.id]);
  assert.ok(hits[0].dmg.isProjectile && !hits[0].dmg.isSplash && !hits[0].dmg.isSkill);
  assert.ok(near.hasBuff('weaken') && near.hasBuff('tocka:snow:' + u.id));
  assert.ok(!far.hasBuff('weaken'));
  check();
});

test('lost ordinary and S3 arrows, intercepted and orphaned snow arrows never burst', () => {
  for (const mode of ['normal', 'skill', 'intercepted', 'alone', 'orphaned']) {
    const { b, u, shoot, spawn, shots, hits, fly, check } = mode === 'skill' ? active() : field();
    const main = spawn(2);
    if (mode !== 'alone') spawn(2.1);
    if (mode !== 'normal') b.addBuff(u, { key: 'tocka:snow' });
    shoot(main);
    b.kill(main);
    if (mode === 'intercepted') b.on('projectileStep', c => { c.cancel = true; });
    if (mode === 'orphaned') {
      b.retreat(u);
      assert.ok(b.redeploy(u, { free: true }));
    }
    fly(12);
    assert.equal(shots.list.length, 0);
    assert.equal(hits.length, 0);
    check();
  }
});

test('a replaced target and a new shooter life cannot inherit an armed burst', () => {
  for (const change of ['target', 'source']) {
    const { b, u, spawn, hits, shoot, fly, check } = field();
    const e = spawn();
    spawn(3.15);
    b._buildEnemyIndex();
    b.addBuff(u, { key: 'tocka:snow' });
    shoot(e);
    if (change === 'target') e.deploySeq++;
    if (change === 'source') {
      b.retreat(u);
      assert.ok(b.redeploy(u, { free: true }));
    }
    fly(10);
    assert.equal(hits.length, change === 'source' ? 1 : 0);
    assert.ok(!e.findBuff('tocka:snow:' + u.id));
    check();
  }
});

test('other skills, rounds and versions use the native arrow speed', () => {
  for (const opts of [{ skillIndex: 1 }, { round: 14 }, { version: 'act3autochess@V3_1' }]) {
    const { spawn, shoot, shots, check } = field(opts);
    shoot(spawn());
    assert.equal(shots.list[0].speed, 10);
    check();
  }
});

function active(opts) {
  const h = field(opts);
  assert.ok(h.u.skill.activate('test', { free: true }));
  assert.ok(h.runUntil(() => h.u.skill.active, 2));
  return h;
}

test('Tocka S3 releases four independent arrows at six, keeping scale and stun across skill end', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, spawn, hits, shots, fly, attacks, check } = active({ grade });
    const victims = [1.28, 1.32, 1.9, 2.45, 2.7].map(d => spawn(d));
    const order = [];
    b.on('statusApplied', c => { if (c.status === 'stun') order.push(['stun', c.target.id]); });
    b.on('hit', c => order.push(['hit', c.target.id, c.target.hasBuff('stun')]), { priority: 100 });
    b._buildEnemyIndex();
    assert.ok(b.forceAttack(u));
    assert.equal(shots.list.length, 4);
    assert.ok(shots.list.every(p => p.speed === 6));
    u.skill.end('test');
    assert.deepEqual(attacks, [true]);
    fly(5);
    assert.deepEqual(order, []);
    assert.equal(hits.length, 0);
    for (const n of [1, 1, 3, 3]) {
      const before = hits.length;
      fly(n);
      assert.equal(hits.length, before + 1);
      const h = hits.at(-1);
      assert.equal(h.target.id, victims[before].id);
      assert.equal(h.target.findBuff('stun')?.timeLeft, 0.5);
      assert.deepEqual(order.splice(0), [['stun', h.target.id], ['hit', h.target.id, true]]);
      assert.ok(Math.abs(h.amount - u.s.atk * (grade === 'a' ? 1.75 : 1.9)) < 1e-4);
    }
    assert.equal(shots.list.length, 0);
    check();
  }
});

test('a faster ordinary arrow bursts before the slower unarmed S3 arrow reaches the same enemy', () => {
  for (const replace of [false, true]) {
    const { b, u, spawn, hits, shoot, fly, check } = active();
    const e = spawn(), neighbor = spawn(3.15);
    b._buildEnemyIndex();
    b.addBuff(u, { key: 'tocka:snow' });
    shoot(e);
    assert.ok(u.findBuff('tocka:snow'));
    u.skill.end('test');
    if (replace) {
      b.retreat(u);
      assert.ok(b.redeploy(u, { free: true }));
    }
    shoot(e);
    fly(9);
    assert.deepEqual(hits.map(h => h.dmg.isSkill), replace ? [false] : [false, false]);
    fly(7);
    assert.deepEqual(hits.map(h => h.target.id), replace ? [e.id, e.id] : [e.id, neighbor.id, e.id]);
    assert.equal(hits.at(-1).dmg.isSkill, true);
    check();
  }
});

test('Tocka S3 retains the previous arrow speed on other boards', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const { b, u, spawn, shoot, shots, check } = active(opts);
    b.addBuff(u, { key: 'tocka:snow' });
    shoot(spawn());
    assert.ok(!u.findBuff('tocka:snow'));
    assert.equal(shots.list[0].speed, 6);
    check();
  }
});

test('only S3 refreshes its four targets at release; no target still means no windup', () => {
  for (const [h, reselect] of [[field(), false], [active(), true], [active({ round: 14 }), true]]) {
    const { u, spawn, step, shots, check } = h;
    step();
    assert.ok(!u.swing);
    const first = spawn(2);
    step();
    assert.deepEqual(u.swing.targets.map(t => t.id), [first.id]);
    const second = spawn(2.2);
    step(u.swing.wind);
    assert.deepEqual(shots.list.map(p => p.target.id), reselect ? [first.id, second.id] : [first.id]);
    check();
  }
});

test('S3 reselects through loss without exceeding four or firing while stunned', () => {
  for (const stop of [false, true]) {
    const { b, u, spawn, step, shots, check } = active();
    const old = [2, 2.05, 2.1, 2.2].map(d => spawn(d));
    step();
    assert.equal(u.swing.targets.length, 4);
    const wind = u.swing.wind;
    old[0].deploySeq++;
    const newcomer = spawn(2.3);
    b.addBuff(newcomer, { key: 'taunt', mods: { taunt: 2 } });
    if (stop) b.applyStatus(u, 'stun', { duration: 1 });
    step(wind);
    assert.deepEqual(shots.list.map(p => p.target.id), stop ? [] : [newcomer.id, ...old.slice(0, 3).map(t => t.id)]);
    if (!stop) assert.equal(shots.list[1].tseq, old[0].deploySeq);
    check();
  }
});

test('S3 preserves a living primary once after capping the release list', () => {
  for (const grade of ['a', 'b']) for (const rank of [2, 5]) {
    const { b, u, spawn, step, shots, check } = active({ grade });
    const first = spawn(2);
    step();
    assert.equal(u.swing.targets[0], first);
    const others = [2.05, 2.1, 2.15, 2.2].map(d => spawn(d));
    for (const e of others.slice(0, rank - 1)) b.addBuff(e, { key: 'taunt', mods: { taunt: 2 } });
    step(u.swing.wind);
    const expected = rank === 5 ? [...others.slice(0, 3), first] : [others[0], first, others[1], others[2]];
    assert.deepEqual(shots.list.map(p => p.target.id), expected.map(e => e.id));
    check();
  }
});

test('S3 restores a living primary outside the range but never a lost life', () => {
  for (const exit of ['outside', 'alone', 'dead', 'replaced']) {
    const { b, u, spawn, step, shots, check } = active();
    const first = spawn(2);
    step();
    const wind = u.swing.wind;
    first.x += 8;
    if (exit === 'dead') b.kill(first);
    if (exit === 'replaced') first.deploySeq++;
    const other = exit === 'alone' ? null : spawn(2.1);
    step(wind);
    const expected = exit === 'dead' || exit === 'replaced' ? other : first;
    assert.deepEqual(shots.list.map(p => p.target.id), [expected.id]);
    check();
  }
});

test('placing the trigger arms exactly the first ordinary shot after a dense S3 volley', () => {
  const { b, u, unit, spawn, hits, fly, shoot, check } = active({ units: [
    { uid: 1, row: 10, col: 3, dir: 'RIGHT', chessId: 'chess_char_5_25_a', skillIndex: 2 },
    { uid: 2, row: 10, col: 4, chessId: 'chess_char_3_23_a', skillIndex: 1 },
  ] });
  assert.ok(unit(2).findBuff('tocka:s3:' + u.id));
  const victims = [2, 2.05, 2.1, 2.15, 2.2].map(d => spawn(d));
  b._buildEnemyIndex();
  assert.ok(b.forceAttack(u));
  fly(12);
  assert.deepEqual(hits.map(h => h.target.id), victims.slice(0, 4).map(e => e.id));
  assert.ok(victims.every(e => !e.findBuff('weaken') && !e.findBuff('tocka:snow:' + u.id)));
  assert.ok(!victims[4].findBuff('stun'));
  u.skill.end('test');
  assert.ok(u.findBuff('tocka:snow'));
  shoot(victims[0]);
  assert.ok(!u.findBuff('tocka:snow'));
  fly(7);
  assert.equal(hits.length, 9);
  assert.ok(victims[4].findBuff('weaken'));
  shoot(victims[0]);
  fly(7);
  assert.equal(hits.length, 10);
  check();
});

test('a snow mark arriving during windup arms the next swing only', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, spawn, step, hits, fly, shots, check } = field({ grade });
    const first = spawn(2), other = spawn(2.2);
    u.skill.opReadyAt = Infinity;
    for (let i = 0; i < 3; i++) {
      u.atkCd = 0;
      step();
      assert.equal(u.swing.targets[0], first);
      if (i === 0) b.addBuff(u, { key: 'tocka:snow' });
      assert.equal(u.hasBuff('tocka:snow'), i < 2);
      step(u.swing.wind);
      assert.equal(shots.list.length, 1);
      assert.equal(u.hasBuff('tocka:snow'), i === 0);
      fly(7);
      assert.deepEqual(hits.splice(0).map(h => h.target.id), i === 1 ? [first.id, other.id] : [first.id]);
    }
    check();
  }
});

test('an immediate ordinary shot selects its mode before attack hooks and never spends a later mark', () => {
  const { b, u, spawn, shoot, hits, fly, check } = field();
  const first = spawn(2), other = spawn(2.2);
  b._buildEnemyIndex();
  b.on('beforeAttack', () => { if (!u.hasBuff('tocka:snow')) b.addBuff(u, { key: 'tocka:snow' }); });
  shoot(first);
  assert.ok(u.hasBuff('tocka:snow'));
  fly(7);
  assert.deepEqual(hits.splice(0).map(h => h.target.id), [first.id]);
  shoot(first);
  assert.ok(!u.hasBuff('tocka:snow'));
  b.addBuff(u, { key: 'tocka:snow' });
  fly(7);
  assert.deepEqual(hits.map(h => h.target.id), [first.id, other.id]);
  assert.ok(u.hasBuff('tocka:snow'));
  check();
});

test('a lost target or new deployment cannot carry an armed swing through release', () => {
  for (const replace of [false, true]) {
    const { b, u, spawn, step, shots, check } = field();
    b.addBuff(u, { key: 'tocka:snow' });
    const e = spawn(2);
    step();
    const wind = u.swing.wind;
    if (replace) {
      b.retreat(u);
      assert.ok(b.redeploy(u, { free: true }));
      u.atkCd = 999;
    } else b.kill(e);
    step(wind);
    assert.equal(shots.list.length, 0);
    assert.equal(u.hasBuff('tocka:snow'), !replace);
    check();
  }
});

test('an interrupted ordinary windup keeps the snow mark until a projectile is launched', () => {
  const { b, u, spawn, step, shots, check } = field();
  b.addBuff(u, { key: 'tocka:snow' });
  spawn(2);
  step();
  assert.ok(u.swing);
  const wind = u.swing.wind;
  b.applyStatus(u, 'stun', { duration: 1 });
  step(wind);
  assert.equal(shots.list.length, 0);
  assert.ok(u.findBuff('tocka:snow'));
  check();
});

test('an already released ordinary snow arrow still bursts after S3 enters its active mode', () => {
  const { b, u, spawn, shoot, step, hits, fly, check } = field();
  assert.ok(u.skill.activate('test', { free: true }));
  step(23);
  assert.ok(!u.skill.active);
  const e = spawn(), neighbor = spawn(3.15);
  b._buildEnemyIndex();
  b.addBuff(u, { key: 'tocka:snow' });
  shoot(e);
  step(2);
  assert.ok(u.skill.active);
  assert.equal(hits.length, 0);
  fly(9);
  assert.deepEqual(hits.map(h => h.target.id), [e.id, neighbor.id]);
  assert.ok(hits.every(h => !h.dmg.isSkill));
  check();
});

test('Tocka S3 stuns a lethal victim but still damages immune enemies, never a replaced life', () => {
  const { b, spawn, shoot, fly, check } = active();
  const lethal = spawn(1.3), immune = spawn(2), lost = spawn(2.1), swapped = spawn(2.3);
  lethal.hp = 1;
  immune.def = { ...immune.def, immune: new Set(['stun']) };
  const seen = [];
  b.on('statusApplied', c => { if (c.target === swapped && c.status === 'stun') swapped.deploySeq++; });
  b.on('hit', c => seen.push([c.target.id, c.target.hasBuff('stun')]));
  shoot(lethal, immune, lost, swapped);
  lost.deploySeq++;
  fly(14);
  assert.deepEqual(seen, [[lethal.id, true], [immune.id, false]]);
  assert.ok(!lethal.alive && !lost.hasBuff('stun') && swapped.hasBuff('stun'));
  check();
});

test('ordinary arrows never stun and legacy S3 keeps its after-hit stun', () => {
  for (const [h, stun] of [[field(), false], [active({ round: 14 }), true]]) {
    const { b, spawn, shoot, fly, check } = h;
    const e = spawn();
    const seen = [];
    b.on('hit', c => seen.push(c.target.hasBuff('stun')));
    shoot(e);
    fly(17);
    assert.deepEqual(seen, [false]);
    assert.equal(e.hasBuff('stun'), stun);
    check();
  }
});

function snowAt(h, e, launch, impact, u = h.u) {
  u.atkCd = 999;
  u.base.atk = launch;
  u.markDirty();
  h.b.addBuff(u, { key: 'tocka:snow' });
  performAttack(h.b, u, effectiveProfile(u), [e]);
  u.base.atk = impact;
  u.markDirty();
  h.fly(12);
}

test('Tocka ordinary, snow and S3 impacts use ranged NORMAL damage, unlike periodic damage', () => {
  for (const mode of ['ordinary', 'snow', 'S3', 'legacy']) {
    const { b, u, spawn, shoot, fly, check, step } = mode === 'S3' ? active() : field({ round: mode === 'legacy' ? 14 : 11 });
    const first = spawn(2), other = spawn(2.2);
    u.atkCd = 999;
    const out = [];
    b.on('damageOutput', ({ source, dmg }) => { if (source === u) out.push(dmg); });
    if (mode === 'snow' || mode === 'legacy') b.addBuff(u, { key: 'tocka:snow' });
    b._buildEnemyIndex();
    if (mode === 'S3') shoot(first, other);
    else shoot(first);
    fly(15);
    assert.equal(out.length, mode === 'ordinary' ? 1 : 2);
    if (mode === 'legacy') {
      assert.deepEqual(out.map(d => d.attackType), ['NORMAL', 'SPLASH']);
      assert.ok(out.every(d => !d.isProjectile));
    } else {
      for (const dmg of out) {
        assert.equal(dmg.applyWay, 'RANGED');
        assert.equal(dmg.attackType, 'NORMAL');
        assert.ok(dmg.isProjectile && !dmg.isSplash && dmg.attackId > 0);
        assert.equal(dmg.attackId, out[0].attackId);
        assert.equal(dmg.isSkill, mode === 'S3');
      }
    }
    if (mode === 'snow') {
      step(30);
      assert.deepEqual(out.slice(2).map(d => [d.attackType, d.isProjectile]), [['BUFF', false], ['BUFF', false]]);
    }
    check();
  }
});

test('snow DoT uses launch ATK for each victim, while direct hits read impact ATK', () => {
  for (const grade of ['a', 'b']) for (const impact of [900, 1100]) {
    const h = field({ grade });
    const { b, spawn, hits, check, step } = h;
    const main = spawn(), near = spawn(3.15);
    b._buildEnemyIndex();
    snowAt(h, main, 1000, impact);
    assert.deepEqual(hits.map(c => c.dmg.amount), [impact, impact]);
    step(29);
    assert.equal(hits.length, 2);
    step();
    const dots = hits.filter(c => c.dmg.type === 'arts');
    assert.deepEqual(dots.map(c => [c.target.id, c.dmg.amount]), [[main.id, 800], [near.id, 800]]);
    check();
  }
});

test('snow DoT keeps the highest launch value on refresh separately per shooter', () => {
  const h = field({ units: [1, 2].map(uid => ({ uid, row: 9 + uid, col: 3, chessId: 'chess_char_5_25_a', skillIndex: 2 })) });
  const { u, unit, spawn, b, check, step } = h;
  const e = spawn(), second = unit(2);
  b._buildEnemyIndex();
  snowAt(h, e, 1000, 900);
  snowAt(h, e, 500, 750, second);
  step(30);
  const dot = source => e.findBuff('tocka:snow:' + source.id);
  const left = dot(u).timeLeft;
  snowAt(h, e, 900, 1200);
  assert.ok(dot(u).timeLeft > left);
  assert.equal(dot(u).data.amount, 800);
  snowAt(h, e, 1100, 800);
  assert.equal(dot(u).data.amount, 880);
  assert.equal(dot(second).data.amount, 400);
  check();
});

test('each snow victim receives DoT then weaken before its own physical hit, even on lethal damage', () => {
  for (const grade of ['a', 'b']) {
    const { u, b, spawn, shoot, fly, check } = field({ grade });
    const main = spawn(2), near = spawn(3.51), far = spawn(3.61), hidden = spawn(2.2);
    b.addBuff(hidden, { key: 'untargetable', flags: { untargetable: true } });
    b._buildEnemyIndex();
    main.hp = near.hp = 1;
    const dot = 'tocka:snow:' + u.id;
    const order = [];
    b.on('statusApplied', ({ target, status, duration }) => {
      if (status === 'weaken') order.push([target.id, status, target.findBuff(dot)?.timeLeft, duration]);
    });
    b.on('hit', ({ target, dmg }) => order.push([target.id, dmg.type, target.findBuff('weaken')?.mods.atkMul]));
    b.addBuff(u, { key: 'tocka:snow' });
    shoot(main);
    fly(5);
    assert.deepEqual(order, []);
    fly(2);
    assert.deepEqual(order, [main, near].flatMap(e => [[e.id, 'weaken', 8, 8], [e.id, 'phys', 0.8]]));
    assert.ok(!main.alive && !near.alive);
    for (const e of [far, hidden]) assert.ok(!e.findBuff(dot) && !e.findBuff('weaken'));
    check();
  }
});

test('snow status callbacks cannot pass damage to a replacement main or splash life', () => {
  for (const swapMain of [true, false]) {
    const { u, b, spawn, shoot, fly, hits, check } = field();
    const main = spawn(), near = spawn(3.15);
    b._buildEnemyIndex();
    const replace = swapMain ? main : near;
    b.on('statusApplied', ({ target, status }) => {
      if (target === replace && status === 'weaken') target.deploySeq++;
    });
    b.addBuff(u, { key: 'tocka:snow' });
    shoot(main);
    fly(9);
    assert.ok(replace.findBuff('weaken'));
    assert.deepEqual(hits.map(c => c.target.id), swapMain ? [] : [main.id]);
    check();
  }
});
