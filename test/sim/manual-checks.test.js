import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chessRec, makeBattle, checkInvariants } from '../helpers/battleHarness.js';
import { DataSource, getDefaultSource } from '../../server/sim/simdata.js';

function wave(rows, { version = 'act3autochess@V3_1_1', split = false, ...opts } = {}) {
  const chess = {}, kits = {}, events = [];
  const units = rows.map(({ col, row = 10, skillType = 'MANUAL', ...spec }, i) => {
    const id = 'check_' + i;
    chess[id] = chessRec({ id, skill: { skillType, spCost: 10, initSp: 10, spType: 'INCREASE_WHEN_ATTACK' } });
    kits[id] = () => ({ skill: { kind: 'instant', trigger: 'SP_FULL', ...spec } });
    return { chessId: id, kind: 'chess', uid: i + 1, row, col };
  });
  const players = split ? units.map((u, seat) => ({
    playerId: 'p' + seat, seat, side: 'L', colOffset: 0, units: [u], bonds: {}, playerEffects: [],
  })) : undefined;
  const data = new DataSource({ config: { version: { id: version } }, chess }, getDefaultSource());
  const h = makeBattle({ modeId: 'mode_multi_abyss', round: 4, data, units, kits, players,
    flags: { startOpCooldown: undefined }, autoFinish: false, ...opts });
  h.b.on('skillStart', ({ unit }) => events.push([h.b.tickCount, unit.uid]));
  h.b.start();
  assert.equal(h.b.errorCount, 0);
  return { ...h, events, at: (i) => h.unit('check_' + i) };
}

test('the first manual visit is tick 21, with no early visits at ticks 3, 9 or 15', () => {
  for (const round of [1, 13]) {
    const h = wave([{ col: 3, castIf: () => false }], { round, flags: { startOpCooldown: 0 } });
    const visits = [];
    const sk = h.at(0).skill;
    const check = sk.checkManualSkill.bind(sk);
    sk.checkManualSkill = () => { visits.push(h.b.tickCount); return check(); };
    h.step(21);
    assert.deepEqual(visits, []);
    h.step(13);
    assert.deepEqual(visits, [21, 27, 33]);
    assert.deepEqual(h.events, []);
    checkInvariants(h.b);
  }
});

test('manual list scans by original column and row, not input order, with only one success per visit', () => {
  const h = wave([{ col: 6 }, { col: 4 }, { col: 4, row: 11 }]);
  h.step(21);
  assert.deepEqual(h.events, []);
  h.step(1);
  assert.deepEqual(h.events, [[21, 3]]);
  h.step(12);
  assert.deepEqual(h.events, [[21, 3], [27, 2], [33, 1]]);
  checkInvariants(h.b);
});

test('the operation limit is per player, while AUTO and direct damage triggers remain independent', () => {
  const a = wave([{ col: 3 }, { col: 5 }], { split: true });
  a.step(22);
  assert.deepEqual(a.events, [[21, 1], [21, 2]]);
  const b = wave([{ col: 3, skillType: 'AUTO' }, { col: 4, trigger: 'TAKE_DAMAGE' }, { col: 5 },
    { col: 6, trigger: 'NEVER' }], { flags: { startOpCooldown: 0 } });
  b.step(3);
  b.at(1).skill.onDamaged();
  b.step(18);
  assert.deepEqual(b.events, [[0, 1], [3, 2]]);
  b.step();
  assert.deepEqual(b.events, [[0, 1], [3, 2], [21, 3]]);
  checkInvariants(a.b);
  checkInvariants(b.b);
});

test('a failed cast condition, silence and a missing target let the next operator try', () => {
  let valid = false;
  const h = wave([{ col: 3, castIf: () => valid }, { col: 4 }, { col: 5, trigger: 'SEARCH' }, { col: 6 }]);
  h.step(18);
  h.b.addBuff(h.at(1), { key: 'quiet', flags: { silence: true }, duration: 0.2 });
  h.step(4);
  assert.deepEqual(h.events, [[21, 4]]);
  assert.equal(h.at(0).skill.ready, true);
  valid = true;
  h.step(12);
  assert.deepEqual(h.events, [[21, 4], [27, 1], [33, 2]]);
  checkInvariants(h.b);
});

test('DEFAULT tests an injured ally on the grid and cannot cast again from the attack callback', () => {
  const h = wave([{ col: 4, trigger: { rule: 'DEFAULT', allies: true } }, { col: 5 }]);
  const s = h.at(0).skill;
  h.at(1).hp /= 2;
  assert.equal(s.onAboutToAttack(), false);
  h.step(22);
  assert.deepEqual(h.events, [[21, 1]]);
  h.step(6);
  assert.deepEqual(h.events, [[21, 1], [27, 2]]);
  checkInvariants(h.b);
});

test('skip ten visits, including while unready, then allow a repeat after 66 ticks', () => {
  const h = wave([{ col: 3 }]);
  h.step(82);
  const s = h.at(0).skill;
  assert.equal(s.ready, false);
  s.addCharge(1);
  h.step(5);
  assert.deepEqual(h.events, [[21, 1]]);
  h.step(1);
  assert.deepEqual(h.events, [[21, 1], [87, 1]]);
  checkInvariants(h.b);
});

test('an earlier success skips the suffix entirely, delaying the repeat by one more scan', () => {
  let open = false;
  const h = wave([{ col: 3, castIf: () => open }, { col: 4 }]);
  h.step(22);
  h.at(1).skill.addCharge(1);
  open = true;
  h.step(66);
  assert.deepEqual(h.events, [[21, 2], [27, 1]]);
  h.step(6);
  assert.deepEqual(h.events, [[21, 2], [27, 1], [93, 2]]);
  checkInvariants(h.b);
});

test('a same-frame replacement keeps board priority but inherits no skipped checks', () => {
  const h = wave([{ col: 3 }, { col: 4 }]);
  h.b.on('skillStart', ({ unit }) => {
    if (h.b.tickCount === 21 && unit.uid === 1) {
      h.b.kill(unit);
      h.b.redeploy(unit);
    }
  });
  h.step(34);
  assert.deepEqual(h.events, [[21, 1], [27, 1], [33, 2]]);
  assert.equal(h.b.errorCount, 0);
  checkInvariants(h.b);
});

test('a timed cast starts at full duration and an explicit initial delay is honored', () => {
  const h = wave([{ col: 3, kind: 'duration', duration: 1 }], { flags: { startOpCooldown: 0.8 } });
  h.step(27);
  assert.deepEqual(h.events, []);
  h.step();
  assert.deepEqual(h.events, [[27, 1]]);
  const s = h.at(0).skill;
  assert.equal(s.timeLeft, 1);
  h.step(29);
  assert.equal(s.active, true);
  h.step();
  assert.equal(s.active, false);
  checkInvariants(h.b);
});

function primeNaturalRecovery(h, missing = 1) {
  const sk = h.at(0).skill;
  // Round four gives the first operator 73 preparation updates. Advance the
  // natural recovery clock so its fourth point (update 120) is 'missing' steps away.
  for (let i = 73 + h.b.tickCount; i < 120 - missing; i++) sk.recoverTimeSp(h.b.dt);
  sk.setSpTotal(sk.spCost - 1);
}

test('the first manual visit sees only natural SP actually credited by its object update', () => {
  for (const [due, blocked, full, cast] of [[20, false, 20, 21], [21, false, 21, 21],
    [22, false, 22, 27], [21, true, 22, 27]]) {
    const h = wave([{ col: 3, spType: 'time', initSp: 0 }]);
    const sk = h.at(0).skill;
    h.step(20);
    primeNaturalRecovery(h, due - 19);
    const credits = [], visits = [];
    if (blocked) h.b.on('spGain', ctx => {
      if (ctx.reason === 'time' && h.b.tickCount === 21) ctx.amount = 0;
    });
    // spGain is a mutable request. Observe the balance after recovery and
    // again on entry to the visit, before a successful cast spends the charge.
    const recover = sk.recoverTimeSp.bind(sk), check = sk.checkManualSkill.bind(sk);
    sk.recoverTimeSp = (...args) => {
      const before = sk.spTotal;
      recover(...args);
      if (before !== sk.spTotal) credits.push([h.b.tickCount, before, sk.spTotal]);
    };
    sk.checkManualSkill = () => {
      visits.push([h.b.tickCount, sk.spTotal]);
      return check();
    };
    h.step(8);
    assert.deepEqual(credits, [[full, 9, 10]]);
    assert.deepEqual(visits, cast === 21 ? [[21, 10], [27, 0]] : [[21, 9], [27, 10]]);
    assert.deepEqual(h.events, [[cast, 1]]);
    assert.equal(h.b.errorCount, 0);
    checkInvariants(h.b);
  }
});

test('manual checks include the current natural SP step, with no grace for a missing second step', () => {
  for (const missing of [1, 2]) {
    const h = wave([{ col: 3, spType: 'time', initSp: 0 }]);
    const sk = h.at(0).skill;
    h.step(21);
    primeNaturalRecovery(h, missing);
    h.step();
    assert.deepEqual(h.events, missing === 1 ? [[21, 1]] : []);
    if (missing === 1) assert.equal(sk.spTotal, 0);
    else assert.equal(sk.ready, false);
    h.step(6);
    assert.deepEqual(h.events, [[missing === 1 ? 21 : 27, 1]]);
    checkInvariants(h.b);
  }
});

test('a failed check, a blocked gain and an unvisited suffix never recover twice', () => {
  const h = wave([{ col: 3, spType: 'time', initSp: 0, castIf: () => false },
    { col: 4, spType: 'time', initSp: 0 }, { col: 5 }, { col: 6, spType: 'time', initSp: 0 }]);
  h.step(21);
  for (const i of [0, 1, 3]) h.at(i).skill.setSpTotal(0);
  const progress = h.b.allyUnits.map((u) => u.skill.spProgress);
  const calls = [];
  h.b.on('spGain', (ctx) => {
    if (ctx.reason !== 'time') return;
    calls.push(ctx.unit.uid);
    if (ctx.unit.uid === 2) ctx.amount = 0;
  });
  h.step();
  assert.deepEqual(h.events, [[21, 3]]);
  assert.deepEqual(calls, [1, 2, 4]);
  for (const i of [0, 1, 3]) {
    assert.equal(h.at(i).skill.spTotal, 0);
    assert.ok(Math.abs(h.at(i).skill.spProgress - progress[i] - (i === 1 ? 0 : h.b.dt)) < 1e-7);
  }
  checkInvariants(h.b);
});

test('an SP hook that replaces the operator cancels the old visit, even on the ready tick', () => {
  const h = wave([{ col: 3, spType: 'time', initSp: 0 }, { col: 4 }]);
  h.step(21);
  const u = h.at(0), seq = u.deploySeq;
  primeNaturalRecovery(h);
  h.b.on('spGain', (ctx) => {
    if (ctx.reason !== 'time' || ctx.unit !== u || u.deploySeq !== seq) return;
    h.b.kill(u);
    h.b.redeploy(u);
    u.skill.setSpTotal(u.skill.spCost);
  });
  h.step();
  assert.notEqual(u.deploySeq, seq);
  assert.deepEqual(h.events, [[21, 2]]);
  h.step(6);
  assert.deepEqual(h.events, [[21, 2], [27, 1]]);
  checkInvariants(h.b);
});

test('a last-step stun stops activation without losing or repeating the recovery', () => {
  const h = wave([{ col: 3, spType: 'time', initSp: 0 }, { col: 4 }]);
  h.step(21);
  const u = h.at(0);
  primeNaturalRecovery(h);
  h.b.on('spGain', (ctx) => {
    if (ctx.reason === 'time' && ctx.unit === u && h.b.tickCount === 21) h.b.applyStatus(u, 'stun', { duration: 0.1 });
  });
  h.step();
  assert.equal(u.skill.ready, true);
  assert.deepEqual(h.events, [[21, 2]]);
  h.step(6);
  assert.deepEqual(h.events, [[21, 2], [27, 1]]);
  checkInvariants(h.b);
});

test('ending a timed skill on a scan tick still holds natural SP until the following step', () => {
  const h = wave([{ col: 3, spType: 'time', initSp: 0, kind: 'duration', duration: 0.2 }]);
  const s = h.at(0).skill;
  h.step(21);
  primeNaturalRecovery(h);
  h.step();
  assert.equal(s.active, true);
  assert.equal(s.timeLeft, 0.2);
  h.step(6);
  assert.equal(s.active, false);
  assert.equal(s.spTotal, 0);
  h.step();
  assert.equal(s.spTotal, 0);
  assert.ok(Math.abs(s.spProgress - h.b.dt) < 0.00001);
  checkInvariants(h.b);
});

test('a pending next attack cannot spend a second charge or block a later operator', () => {
  const h = wave([{ col: 3, attack: {}, charges: 2 }, { col: 4, castIf: () => h.b.tickCount >= 87 }]);
  h.at(0).skill.addCharge(1);
  h.step(88);
  assert.deepEqual(h.events, [[21, 1], [87, 2]]);
  assert.equal(h.at(0).skill.charges, 1);
  assert.equal(h.at(0).skill.pending, true);
  checkInvariants(h.b);
});

test('other versions, modes, kinds and round numbers keep their legacy initial delay and independent casts', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { version: 'act2autochess' }, { version: 'act1autochess' },
    { modeId: 'mode_multi_normal' }, { kind: 'unite' }, { kind: 'boss' }, { round: 0 }, { round: 14 }]) {
    const h = wave([{ col: 3 }, { col: 4 }], opts);
    h.step(90);
    assert.deepEqual(h.events, []);
    h.step();
    assert.deepEqual(h.events, [[90, 1], [90, 2]]);
    checkInvariants(h.b);
  }
});
