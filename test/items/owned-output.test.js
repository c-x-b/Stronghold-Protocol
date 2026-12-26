import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData, battleStore } from '../../server/sim/content/support/index.js';
import { installItem } from '../../server/sim/content/items/battle.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field(item, { grade = 'a', lent = false, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const id = 'chess_item_' + item + '_e_' + grade;
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 8, autoFinish: false,
    units: [{ uid: 1, row: 10, col: 3, chessId: 'chess_char_1_07_a', skillIndex: 1, items: lent ? [] : [id] }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.skill.opReadyAt = Infinity;
  u.atkCd = 999;
  const grant = lent ? installItem(b, u, id, { lent }) : [...battleStore(b, 'items:rt').grants.get(u).values()][0];
  const enemy = (col = 6) => h.spawn('enemy_1046_agent', { pos: [10, col], mods: { speedMul: 0, hpMul: 100 } });
  const events = [];
  b.on('statusApplied', ({ source, target, status, duration }) => {
    if (source === u) events.push([target.id, status, duration]);
  });
  const hit = (target, amount = 1) => b.dealDamage({ source: u, target, amount, type: 'true', isSkill: true });
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, u, grant, enemy, hit, events, check };
}

test('silence begins only on impact, once on the original target, with resistance intact', () => {
  for (const grade of ['a', 'b']) for (const lost of [false, true]) {
    const { u, b, enemy, events, check } = field('3_07', { grade });
    const e = enemy();
    assert.equal(u.s.res - u.base.res, grade === 'a' ? 20 : 30);
    assert.ok(b.forceAttack(u, [e]));
    assert.equal(b.projectiles.list.length, 1);
    b.projectiles.update(b.dt);
    assert.deepEqual(events, []);
    if (lost) { b.kill(e); enemy(); }
    for (let i = 0; i < 8; i++) b.projectiles.update(b.dt);
    assert.equal(b.projectiles.list.length, 0);
    assert.deepEqual(events, lost ? [] : [[e.id, 'silence', 5]]);
    check();
  }
});

test('silence applies to each output, including splash and skills, before shield absorption', () => {
  const { b, u, grant, hit, enemy, events, check } = field('3_07');
  const targets = [enemy(), enemy(), enemy()];
  b.addBuff(targets[0], { key: 'block', shieldHits: 1 });
  assert.equal(hit(targets[0]), 0);
  for (const target of targets.slice(1)) b.dealDamage({ source: u, target, amount: 1, type: 'arts', isSplash: true });
  assert.deepEqual(events, targets.map(t => [t.id, 'silence', 5]));
  const immune = enemy();
  immune.def = { ...immune.def, immune: new Set(['silence']) };
  hit(immune);
  const t = enemy();
  b.dealElementDamage({ source: u, target: t, amount: 1, element: 'neural' });
  b.dealHPLose({ source: u, target: t, amount: 1, tags: ['bond:egir:devour'] });
  b.dealDamage({ source: null, credit: u, target: t, amount: 1, type: 'true' });
  b.on('hit', c => { if (c.target === t) c.dmg.cancel = true; });
  hit(t);
  grant.dispose();
  hit(targets[0]);
  assert.equal(events.length, 3);
  check();
});

test('lent equipment and non-regulation fields still apply silence at attack time', () => {
  for (const opts of [{ lent: true }, { round: 14 }, { modeId: 'mode_multi_normal' }]) {
    const { u, b, enemy, events, hit, check } = field('3_07', opts);
    const e = enemy();
    hit(e);
    assert.deepEqual(events, []);
    assert.ok(b.forceAttack(u, [e]));
    assert.deepEqual(events, [[e.id, 'silence', 5]]);
    check();
  }
});

function ice(opts, values) {
  const h = field('4_10', opts);
  let count = 0;
  h.b.rng = Object.assign(() => values[count++] ?? 1, h.b.rng);
  return { ...h, draws: () => count };
}

test('each ice output rolls once even if the victim is shielded, immune or dies', () => {
  const { b, u, enemy, hit, draws, check, events } = ice({}, Array(7).fill(0.05));
  const e = enemy();
  for (let i = 0; i < 3; i++) hit(e);
  assert.equal(draws(), 3);
  assert.ok(e.findBuff('freeze'));
  const blocked = enemy();
  b.addBuff(blocked, { key: 'shield', shieldHits: 1 });
  assert.equal(hit(blocked), 0);
  assert.ok(blocked.findBuff('cold'));
  assert.equal(draws(), 4);
  const lethal = enemy();
  hit(lethal, 1e8);
  assert.ok(!lethal.alive);
  assert.equal(draws(), 5);
  const immune = enemy();
  immune.def = { ...immune.def, immune: new Set(['frozen']) };
  hit(immune);
  assert.equal(draws(), 6);
  hit(immune);
  assert.equal(draws(), 7);
  assert.ok(immune.findBuff('cold') && !immune.findBuff('freeze'));
  const t = enemy();
  b.on('hit', c => { if (c.target === t) c.dmg.cancel = true; });
  hit(t);
  b.dealElementDamage({ source: u, target: t, amount: 1, element: 'neural' });
  b.dealHPLose({ source: u, target: t, amount: 1 });
  assert.equal(draws(), 7);
  assert.ok(events.some(([id, key, d]) => id === blocked.id && key === 'cold' && d === 1.5));
  check();
});

test('ice uses each grade’s probability and stops drawing on disposal', () => {
  for (const grade of ['a', 'b']) {
    const { grant, enemy, hit, draws, check } = ice({ grade }, [0.1, 0.15]);
    const a = enemy(), b = enemy();
    hit(a);
    hit(b);
    assert.ok(a.findBuff('cold'));
    assert.equal(!!b.findBuff('cold'), grade === 'b');
    grant.dispose();
    hit(enemy());
    assert.equal(draws(), 2);
    check();
  }
});

test('other rulesets and lent ice keep the HP damage gate', () => {
  for (const opts of [{ round: 14 }, { lent: true }]) {
    const { b, enemy, hit, draws, check } = ice(opts, [0]);
    const e = enemy();
    b.addBuff(e, { key: 'shield', shieldHits: 1 });
    hit(e);
    assert.equal(draws(), 0);
    hit(e);
    assert.equal(draws(), 1);
    assert.ok(e.findBuff('cold'));
    check();
  }
});

test('ice Dice includes its float upper bound without extending the legacy roll', () => {
  const f = Math.fround;
  for (const [grade, p] of [['a', 0.12], ['b', 0.20]]) {
    const upper = f(f(p) + f(1e-5));
    for (const round of [8, 14]) {
      const { enemy, hit, draws, check } = ice({ grade, round }, [p, upper, upper + 0.00001]);
      const results = [enemy(), enemy(), enemy()].map(e => { hit(e); return !!e.findBuff('cold'); });
      assert.deepEqual(results, round === 8 ? [true, true, false] : [false, false, false]);
      assert.equal(draws(), 3);
      check();
    }
  }
});

test('the grenade checks for its active child on impact, not when the shot is released', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, enemy, step, events, check } = field('3_10', { grade });
    b.retreat(u);
    assert.ok(b.redeploy(u, { free: true }));
    u.atkCd = 999;
    step(297);
    const e = enemy();
    assert.ok(b.forceAttack(u, [e]));
    assert.deepEqual(events, []);
    step(7);
    assert.deepEqual(events, grade === 'a' ? [] : [[e.id, 'stun', 2]]);
    check();
  }
});

test('grenade counts preparation, survives movement and expires in buff order', () => {
  const { b, u, grant, enemy, step, hit, events, check } = field('3_10');
  const key = grant.scope.key('core');
  step(300 - u._openingBlock.updates);
  assert.ok(u.findBuff(key).timeLeft > 0);
  assert.ok(b.moveRedeploy(u, 10, 4));
  const e = enemy();
  hit(e);
  assert.deepEqual(events, [[e.id, 'stun', 2]]);
  b._tickBuffs(b.dt);
  assert.ok(!u.findBuff(key));
  hit(e);
  assert.equal(events.length, 1);
  b.retreat(u);
  assert.ok(b.redeploy(u, { free: true }));
  assert.equal(u.findBuff(key).timeLeft, 10);
  hit(e);
  assert.equal(events.length, 2);
  b.kill(u);
  assert.ok(!u.findBuff(key));
  hit(e);
  assert.equal(events.length, 2);
  check();
});

test('older grenade grants still stun at launch', () => {
  for (const opts of [{ round: 14 }, { lent: true }]) {
    const { b, u, events, hit, enemy, check } = field('3_10', opts);
    const e = enemy();
    hit(e);
    assert.equal(events.length, 0);
    assert.ok(b.forceAttack(u, [e]));
    assert.deepEqual(events, [[e.id, 'stun', 2]]);
    check();
  }
});

function electric(opts = {}) {
  const h = field('5_07', opts);
  let count = 0;
  h.b.rng = Object.assign(() => { count++; return 0; }, h.b.rng);
  return { ...h, draws: () => count };
}

test('the owned electric hammer rolls on output before shields and only later hits gain penetration', () => {
  const { b, u, enemy, hit, draws, check } = electric();
  const e = enemy(), penetration = [];
  b.on('damageOutput', ({ dmg }) => penetration.push([dmg.defIgnorePct, dmg.resIgnorePct]));
  b.addBuff(e, { key: 'block', shieldHits: 1 });
  assert.equal(hit(e), 0);
  assert.equal(draws(), 1);
  assert.equal(e.findBuff('palsy').stacks, 1);
  hit(e);
  assert.equal(draws(), 2);
  assert.deepEqual(penetration, [[0, 0], [0.3, 0.3]]);
  b.dealDamage({ source: u, target: e, amount: 1, type: 'true', tags: ['item'] });
  assert.equal(draws(), 3);
  hit(e, e.hp + 1);
  assert.equal(draws(), 4);
  assert.ok(!e.alive);
  check();
});

test('cancelled outputs, the Christine talent and elemental gauge fills do not spend a draw', () => {
  const { b, u, enemy, draws, hit, check } = electric();
  const e = enemy();
  b.on('damageOutput', ({ dmg }) => { dmg.cancel = true; }, { once: true, priority: 100 });
  hit(e);
  for (const tag of ['christ:feast', 'christ_t_1[damage]']) {
    b.dealDamage({ source: u, target: e, amount: 1, type: 'elemental', tags: [tag] });
  }
  b.dealDamage(u, e, { amount: 1, type: 'element', element: 'burn' });
  assert.equal(draws(), 0);
  assert.ok(!e.findBuff('palsy'));
  check();
});

test('an electric loan and an owned grant share one roll, even when ownership ends during output', () => {
  const { b, u, grant, enemy, hit, draws, check } = electric({ lent: true });
  const e = enemy();
  const block = () => {
    b.addBuff(e, { key: 'block', shieldHits: 1 });
    assert.equal(hit(e), 0);
  };
  block();
  assert.equal(draws(), 0);
  const own = installItem(b, u, grant.id);
  block();
  assert.equal(draws(), 1);
  b.on('statusApplied', () => own.dispose(), { once: true });
  hit(e);
  assert.equal(draws(), 2);
  block();
  assert.equal(draws(), 2);
  hit(e);
  assert.equal(draws(), 3);
  grant.dispose();
  hit(e);
  assert.equal(draws(), 3);
  const again = installItem(b, u, grant.id);
  hit(e);
  assert.equal(draws(), 4);
  again.dispose();
  check();
});

test('outside regulation the electric hammer retains its post-damage condition', () => {
  for (const opts of [{ round: 14 }, { version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }]) {
    const { b, enemy, hit, draws } = electric(opts);
    const e = enemy();
    b.addBuff(e, { key: 'block', shieldHits: 1 });
    assert.equal(hit(e), 0);
    assert.equal(draws(), 0);
    hit(e);
    assert.equal(draws(), 1);
  }
});

function supplement({ grade = 'a', lent = false, second = true, ...opts } = {}) {
  const item = 'chess_item_3_13_e_' + grade;
  const h = field('3_13', { grade, lent, units: [{ uid: 1, row: 10, col: 3, chessId: 'chess_char_1_06_a',
    skillIndex: 1, items: lent ? [] : [item] }], bonds: {
    kjeragShip: { count: 3, active: true, tier: 1, layers: 5 },
    steadShip: { count: second ? 3 : 0, active: second, tier: second ? 1 : 0, layers: 0 },
  }, ...opts });
  const layers = () => ['kjeragShip', 'steadShip'].map(key => h.b.tempLayers(h.u.ownerId, key));
  return { ...h, layers };
}

test('Supplement counts each output before injury, including lethal, absorbed and item damage', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, enemy, layers, hit, check } = supplement({ grade });
    const amount = grade === 'a' ? 1 : 2;
    const e = enemy(), other = enemy(7);
    const observed = [];
    b.on('damageBeforeApply', c => { if (c.source === u) observed.push(layers()); });
    hit(e, e.hp + 1);
    assert.ok(!e.alive);
    b.addBuff(other, { key: 'shield', shieldHits: 1 });
    assert.equal(hit(other), 0);
    b.dealDamage(u, other, { amount: 1, type: 'true', tags: ['item'] });
    assert.deepEqual(observed, [1, 2, 3].map(n => [n * amount, n * amount]));
    for (let i = 0; i < 14; i++) hit(other);
    assert.deepEqual(layers(), [12 * amount, 12 * amount]);
    assert.equal(b.getPlayer(u.ownerId).bonds.kjeragShip.layers, 5);
    check();
  }
});

test('Supplement excludes cancellation, gauges, HP loss, source credit alone and inactive bonds', () => {
  const { b, u, grant, enemy, layers, hit, check } = supplement({ second: false });
  const e = enemy();
  b.on('damageOutput', ({ dmg }) => { dmg.cancel = true; }, { once: true, priority: 100 });
  hit(e);
  b.dealDamage(u, e, { amount: 1, type: 'element', element: 'burn' });
  b.dealHPLose({ source: u, target: e, amount: 1, type: 'true' });
  b.dealDamage(u, e, { amount: 1, type: 'true', sourceless: true });
  assert.deepEqual(layers(), [0, 0]);
  hit(e);
  grant.dispose();
  hit(e);
  assert.deepEqual(layers(), [1, 0]);
  check();
});

test('a lent Supplement and previous rules still require surviving enemy HP loss', () => {
  for (const opts of [{ lent: true }, { round: 14 }, { version: 'act3autochess@V3_1' }]) {
    const { enemy, hit, layers, check } = supplement(opts);
    const e = enemy();
    hit(e, e.hp + 1);
    assert.deepEqual(layers(), [0, 0]);
    hit(enemy(7));
    assert.deepEqual(layers(), [1, 1]);
    check();
  }
});

test('Supplement observes two victims of one attack independently', () => {
  const { b, u, enemy, layers, check } = supplement();
  for (const target of [enemy(), enemy(7)]) {
    b.dealDamage(u, target, { amount: 1, type: 'true', isAttack: true, attackId: 10 });
  }
  assert.deepEqual(layers(), [2, 2]);
  check();
});
