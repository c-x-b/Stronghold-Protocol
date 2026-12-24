import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { allyWindup, effectiveProfile } from '../../server/sim/ai.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

const data = getVersionData('act3autochess@V3_1_1');
const dt = 143165440 / 2 ** 32;
after(() => { setGameData(null); resetData(); });

function field({ gold = false, before = 0, spawn, piece, ...opts } = {}) {
  setGameData(data);
  const earlier = Array.from({ length: before }, (_, i) => ({
    uid: i + 2, chessId: 'chess_char_1_02_a', row: 9 + i % 4, col: 2 + Math.floor(i / 4),
  }));
  const h = makeBattle({
    modeId: 'mode_multi_abyss', round: 6, autoFinish: false, data: new DataSource(data), hooks: [],
    units: [{ uid: 1, chessId: gold ? 'chess_char_2_16_b' : 'chess_char_2_16_a', row: 10, col: 8, ...piece }, ...earlier],
    enemies: spawn == null ? [] : [{
      key: 'enemy_1046_agent', time: spawn / 30, pos: [10, 8], mods: { hpMul: 100, speedMul: 0 },
    }],
    ...opts,
  });
  h.b.start();
  const u = h.unit(1);
  return { ...h, u, sk: u.skill, finish() { h.invariants(); assert.equal(h.b.errorCount, 0); } };
}

const late = { round: 1, before: 7 }; // 29 preparation updates. Locate is t1.
const attack = u => effectiveProfile(u).dmgType;

test('Utage S2 switches attacks and loses HP at Locate, after the activation event', () => {
  for (const gold of [false, true]) {
    const hp = gold ? 3417 : 2583, atk = gold ? 735 : 598, boosted = gold ? 13230 : 9867;
    const duration = gold ? 15 : 14;
    for (const [round, before, a] of [[1, 7, 29], [3, 8, 30], [5, 9, 31], [2, 7, 32], [6, 0, 79]]) {
      const seen = [];
      const { b, u, sk, step, finish } = field({ gold, round, before, spawn: 0, setup(b) {
        b.on('skillStart', ({ unit }) => {
          if (unit.uid === 1) seen.push([b.tickCount, unit.hp, unit.s.atk, attack(unit)]);
        });
        b.on('hpChanged', ({ target, kind, source, credit, delta }) => {
          if (target.uid === 1) seen.push([kind, source === target, credit === target, delta, Math.round(target.s.atk * 10), attack(target)]);
        });
      } });
      const locate = 30 - a;
      assert.equal(sk.id, 'skchr_utage_2');
      assert.equal(u._openingBlock.updates, a);
      assert.equal(u.hp, locate >= 0 ? hp : hp / 2);
      assert.equal(sk.timeLeft, locate >= 0 ? 0 : duration - (a - 31) * dt);
      if (locate >= 0) {
        step(locate);
        assert.equal(sk.active, false);
        assert.deepEqual(seen, []);
        step();
        assert.equal(u.swing, null);
        assert.equal(sk.timeLeft, duration);
      }
      assert.deepEqual(seen, [[Math.max(0, locate), hp, atk, 'phys'], ['hpLoss', true, true, -hp / 2, boosted, 'arts']]);
      assert.equal(sk.activations, 1);
      assert.equal(u.hp, hp / 2);
      const first = b.tickCount;
      step();
      assert.equal(sk.timeLeft, duration - (first - locate) * dt);
      assert.equal(u.swing?.prof.dmgType, 'arts');
      assert.equal(!!u.swing.prof.isSkill, false);
      finish();
    }
  }
});

test('the debit reads current HP after incoming damage and recovery, bypassing both shield kinds and injury effects', () => {
  for (const gold of [false, true]) for (const shield of ['shield', 'shieldHits']) {
    const { b, u, step, finish } = field({ ...late, gold });
    assert.equal(b.dealDamage({ source: null, target: u, amount: 200, type: 'true' }), 200);
    step();
    assert.equal(b.heal({ source: u, target: u, amount: 60, mode: 'regen' }), 60);
    const amount = shield === 'shield' ? 500 : 1;
    const barrier = b.addBuff(u, { key: 'test', [shield]: amount });
    const events = [];
    for (const key of ['hit', 'damageApplied', 'modifierApplied', 'spGain', 'fatal', 'hpChanged']) {
      b.on(key, ({ unit, target }) => { if ((unit ?? target) === u) events.push(key); });
    }
    step();
    assert.equal(u.hp, gold ? 1638.5 : 1221.5);
    assert.equal(barrier[shield], amount);
    assert.deepEqual(events, ['hpChanged']);
    finish();
  }
});

test('an activation callback can change the HP basis before the mode attaches', () => {
  const { b, u, step, finish } = field(late);
  const log = [];
  b.on('skillStart', ({ unit }) => {
    if (unit === u) b.dealDamage({ source: null, target: u, amount: 200, type: 'true' });
  });
  b.on('damaged', ({ source, target, dmg, amount }) => {
    if (target === u) log.push([source === u, dmg.tags.includes('hpLoss'), amount]);
  });
  step(2);
  assert.deepEqual(log, [[false, false, 200], [true, true, 1191.5]]);
  assert.equal(u.hp, 1191.5);
  finish();
});

test('the opening self-loss leaves at least one HP', () => {
  for (const hp of [2, 1.5, 1]) {
    const { b, u, step, finish } = field(late);
    b.dealHPLose({ source: null, target: u, amount: u.hp - hp });
    step(2);
    assert.equal(u.hp, 1);
    assert.ok(u.alive);
    assert.equal(attack(u), 'arts');
    finish();
  }
});

// Anchor the boundary to an observed wind-up, independent of the ASPD talent's sampling period.
function atExpiry(gold, delta) {
  const h = field({ gold });
  const end = gold ? 402 : 372, due = end + delta;
  h.step();
  const wind = allyWindup(h.b, h.u);
  h.step(due - wind - 1);
  const enemy = h.spawn('enemy_1046_agent', { pos: [10, 8], mods: { speedMul: 0, hpMul: 100 } });
  h.step();
  assert.equal(h.u.swing?.at, due);
  return { ...h, enemy, end, due };
}

test('switching back keeps a completed arts hit, cancels an unissued hit and keeps the block', () => {
  for (const gold of [false, true]) for (const delta of [-1, 0, 1]) {
    const { b, u, sk, step, finish, enemy, end, due } = atExpiry(gold, delta);
    const seen = [];
    b.on('beforeAttack', ({ attacker, profile, isSkill }) => {
      if (attacker === u) seen.push([b.tickCount, profile.dmgType, isSkill]);
    });
    b.on('damaged', ({ source, type }) => { if (source === u) seen.push([b.tickCount, type]); });
    step(end - b.tickCount);
    assert.equal(sk.timeLeft * 2 ** 32, (gold ? 15 : 14) * 4096);
    assert.equal(attack(u), 'arts');
    step();
    assert.equal(sk.active, false);
    assert.equal(attack(u), 'phys');
    assert.equal(u.swing, null);
    assert.equal(enemy.blockedBy, u);
    const issued = delta < 0 ? [[due, 'arts', false], [due, 'arts']] : [];
    assert.deepEqual(seen, issued);
    step();
    assert.equal(u.swing?.prof.dmgType, 'phys');
    const next = u.swing.at;
    step(next - b.tickCount + 1);
    assert.deepEqual(seen, [...issued, [next, 'phys', false], [next, 'phys']]);
    finish();
  }
});

function breakaway(opts = {}) {
  return field({ ...opts, players: [{
    playerId: 'p1', seat: 0, side: 'L', bonds: {},
    units: [{ uid: 1, chessId: 'chess_char_2_16_a', row: 10, col: 8 }],
    commandMarks: [{ id: 1, uid: 1, tag: 'eff_band22' }],
    commandReserves: [{ uid: 2, chessId: 'chess_char_1_02_a', row: 10, col: 8, commandReserveFor: 1 }],
  }] });
}

test('the breakaway command waits for damage, even when Locate costs half of current HP', () => {
  const { b, u, unit, finish } = breakaway();
  assert.ok(u.alive);
  assert.equal(u.hp, 1291.5);
  assert.equal(unit(2).alive, false);
  b.dealDamage({ source: null, target: u, type: 'true', amount: 10 });
  assert.equal(u.alive, false);
  assert.ok(unit(2).alive);
  finish();
});

test('unrelated HP loss and older rules retain their original breakaway behavior', () => {
  const { b, u, unit, finish } = breakaway();
  b.dealHPLose({ source: u, target: u, amount: 10 });
  assert.ok(unit(2).alive);
  finish();
  const other = breakaway({ modeId: 'mode_multi_normal' });
  assert.equal(other.u.alive, false);
  assert.ok(other.unit(2).alive);
  other.finish();
});

test('only the ordinary attack changes type, not independent physical additions', () => {
  const { b, u, spawn, finish } = field();
  const target = spawn('enemy_1046_agent', { pos: [10, 8] });
  const seen = [];
  b.on('damaged', ({ type }) => seen.push(type));
  b.dealDamage({ source: u, target, type: 'phys', amount: 400, isAttack: true, attackType: 'ADDITION' });
  assert.deepEqual(seen, ['phys']);
  finish();
});

test('Locate can attach during control and expiry still cancels a controlled attack', () => {
  for (const key of ['stun', 'freeze']) {
    const lateCast = field({ ...late, spawn: 0 });
    assert.ok(lateCast.b.applyStatus(lateCast.u, key, { duration: 2 / 30, force: true }));
    lateCast.step(2);
    assert.equal(lateCast.u.hp, 1291.5);
    assert.equal(lateCast.sk.timeLeft, 14);
    lateCast.step();
    assert.equal(lateCast.u.swing, null);
    lateCast.step();
    assert.equal(lateCast.u.swing?.prof.dmgType, 'arts');
    lateCast.finish();

    for (const delta of [-1, 0]) {
      const { b, u, sk, step, finish, due } = atExpiry(false, delta);
      const released = [];
      b.on('unblocked', ({ blocker }) => { if (blocker === u) released.push(b.tickCount); });
      step(due - b.tickCount);
      assert.equal(u.blocking.length, 1);
      assert.ok(b.applyStatus(u, key, { duration: 1 / 30, force: true }));
      step(2);
      assert.equal(u.stats.attacks, 0);
      assert.equal(sk.active, false);
      assert.equal(u.swing, null);
      assert.deepEqual(released, key === 'stun' ? [due] : []);
      step();
      assert.equal(u.swing?.prof.dmgType, 'phys');
      finish();
    }
  }
});

test('an exit before Locate cancels the cast and a new deployment pays only once', () => {
  for (const exit of ['retreat', 'kill']) {
    const { b, u, sk, step, finish } = field(late);
    assert.equal(sk.activate('manual', { free: true }), false);
    step();
    b[exit](u);
    assert.equal(sk.activations, 0);
    assert.ok(b.redeploy(u));
    assert.equal(u.hp, 1291.5);
    step();
    assert.equal(sk.activations, 1);
    assert.equal(sk.timeLeft, 14 - 1 / 30);
    assert.equal(u.hp, 1291.5);
    finish();
  }
});

test('movement before or after Locate keeps the original life and its single debit', () => {
  for (const move of ['moveRedeploy', 'relocate']) {
    const { b, u, sk, step, finish } = field(late);
    assert.ok(b[move](u, 11, 8));
    step();
    assert.equal(u.hp, 2583);
    step();
    assert.equal(u.hp, 1291.5);
    assert.ok(b[move](u, 10, 8));
    step();
    assert.equal(u.hp, 1291.5);
    assert.equal(sk.activations, 1);
    assert.equal(sk.timeLeft, 14 - dt);
    finish();
  }
});

test('a stop or redeploy before or during payment cannot leave an old cast on the new life', () => {
  for (const hook of ['skillStart', 'tick', 'hpChanged', 'skillEnd']) for (const action of ['stop', 'retreat', 'kill']) {
    if (hook === 'skillEnd' && action === 'stop') continue;
    const { b, u, sk, step, finish } = field(late);
    let fired = false;
    const paid = [];
    b.on('hpChanged', ({ target, kind, delta }) => { if (target === u && kind === 'hpLoss') paid.push(delta); });
    b.on(hook, ({ unit, target }) => {
      if (fired || (hook === 'tick' ? b.tickCount !== 1 : (unit ?? target) !== u)) return;
      fired = true;
      if (action === 'stop') sk.stop();
      else { b[action](u); b.redeploy(u); }
    });
    step(hook === 'skillEnd' ? 423 : 2);
    assert.ok(fired);
    const paidBefore = hook === 'hpChanged' || hook === 'skillEnd', again = action !== 'stop';
    assert.equal(sk.activations, again ? 2 : 1);
    assert.equal(sk.active, again);
    assert.deepEqual(paid, Array(Number(paidBefore) + Number(again)).fill(-1291.5));
    assert.equal(u.hp, paidBefore || again ? 1291.5 : 2583);
    step();
    assert.equal(u.hp, paidBefore || again ? 1291.5 : 2583);
    finish();
  }
});

test('older rules, other modes, substitutes, bench entrants and S1 keep their existing path', () => {
  const old = new DataSource({ ...data, config: { ...data.config, version: { ...data.config.version, id: 'act3autochess@V3_1' } } });
  for (const opts of [{ modeId: 'mode_multi_normal' }, { data: old }, { round: 14 }, { kind: 'unite' }]) {
    const { u, sk, step, finish } = field(opts);
    assert.equal(u.hp, 1291.5);
    assert.equal(sk.timeLeft, 14);
    assert.equal(attack(u), 'phys');
    step();
    assert.equal(sk.timeLeft, 14 - 1 / 30);
    finish();
  }
  const reserve = field({ piece: { commandReserveFor: 2 } });
  assert.equal(reserve.u.deployed, false);
  reserve.u.deferDeploy = false;
  assert.ok(reserve.b.redeploy(reserve.u, { free: true }));
  assert.equal(reserve.u.hp, 1291.5);
  assert.equal(reserve.sk.timeLeft, 14);
  reserve.finish();
  const s1 = field({ piece: { skillIndex: 0 } });
  assert.equal(s1.sk.id, 'skchr_utage_1');
  assert.equal(s1.u.hp, s1.u.s.maxHp);
  s1.finish();
});

test('the Mizuki garrison responds to outgoing damage and excludes the skill HP cost', () => {
  const { b, u, spawn, finish } = field({
    units: [
      { uid: 1, chessId: 'chess_char_2_16_a', row: 10, col: 8 },
      { uid: 2, chessId: 'chess_char_4_11_a', row: 11, col: 8 },
      { uid: 3, chessId: 'chess_char_1_03_a', row: 9, col: 2 },
      { uid: 4, chessId: 'chess_char_2_23_a', row: 9, col: 4 },
    ],
    bonds: { egirShip: { active: true, count: 3, tier: 1, layers: 20 } },
  });
  const enemy = spawn('enemy_1046_agent', { pos: [10, 8] });
  const key = 'gar:garrison_59_a:slow';
  b.dealDamage({ source: u, target: enemy, amount: 100, type: 'true' });
  assert.equal(enemy.findBuff(key)?.mods.moveMul, 0.99);
  assert.ok(!u.findBuff(key));
  finish();
});

test('camouflage waits for actual damage following the skill cost', () => {
  const { b, u, finish } = field({ piece: { items: ['chess_item_4_03_e_a'] } });
  assert.ok(!u.s.flags.stealth);
  b.dealDamage({ source: null, target: u, type: 'true', amount: 10 });
  assert.ok(u.s.flags.stealth);
  finish();
});
