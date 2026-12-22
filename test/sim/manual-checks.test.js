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

test('manual list scans by original column and row, not input order, with only one success per visit', () => {
  const h = wave([{ col: 6 }, { col: 4 }, { col: 4, row: 11 }]);
  h.step(3);
  assert.deepEqual(h.events, []);
  h.step(1);
  assert.deepEqual(h.events, [[3, 3]]);
  h.step(12);
  assert.deepEqual(h.events, [[3, 3], [9, 2], [15, 1]]);
  checkInvariants(h.b);
});

test('the operation limit is per player, while AUTO and direct damage triggers remain independent', () => {
  const a = wave([{ col: 3 }, { col: 5 }], { split: true });
  a.step(4);
  assert.deepEqual(a.events, [[3, 1], [3, 2]]);
  const b = wave([{ col: 3, skillType: 'AUTO' }, { col: 4, trigger: 'TAKE_DAMAGE' }, { col: 5 },
    { col: 6, trigger: 'NEVER' }], { flags: { startOpCooldown: 0 } });
  b.step(3);
  b.at(1).skill.onDamaged();
  b.step(7);
  assert.deepEqual(b.events, [[0, 1], [3, 2], [3, 3]]);
  checkInvariants(a.b);
  checkInvariants(b.b);
});

test('a failed cast condition, silence and a missing target let the next operator try', () => {
  let valid = false;
  const h = wave([{ col: 3, castIf: () => valid }, { col: 4 }, { col: 5, trigger: 'SEARCH' }, { col: 6 }]);
  h.b.addBuff(h.at(1), { key: 'quiet', flags: { silence: true }, duration: 0.2 });
  h.step(4);
  assert.deepEqual(h.events, [[3, 4]]);
  assert.equal(h.at(0).skill.ready, true);
  valid = true;
  h.step(12);
  assert.deepEqual(h.events, [[3, 4], [9, 1], [15, 2]]);
  checkInvariants(h.b);
});

test('DEFAULT tests an injured ally on the grid and cannot cast again from the attack callback', () => {
  const h = wave([{ col: 4, trigger: { rule: 'DEFAULT', allies: true } }, { col: 5 }]);
  const s = h.at(0).skill;
  h.at(1).hp /= 2;
  assert.equal(s.onAboutToAttack(), false);
  h.step(4);
  assert.deepEqual(h.events, [[3, 1]]);
  h.step(6);
  assert.deepEqual(h.events, [[3, 1], [9, 2]]);
  checkInvariants(h.b);
});

test('skip ten visits, including while unready, then allow a repeat after 66 ticks', () => {
  const h = wave([{ col: 3 }]);
  h.step(64);
  const s = h.at(0).skill;
  assert.equal(s.ready, false);
  s.addCharge(1);
  h.step(5);
  assert.deepEqual(h.events, [[3, 1]]);
  h.step(1);
  assert.deepEqual(h.events, [[3, 1], [69, 1]]);
  checkInvariants(h.b);
});

test('an earlier success skips the suffix entirely, delaying the repeat by one more scan', () => {
  let open = false;
  const h = wave([{ col: 3, castIf: () => open }, { col: 4 }]);
  h.step(4);
  h.at(1).skill.addCharge(1);
  open = true;
  h.step(66);
  assert.deepEqual(h.events, [[3, 2], [9, 1]]);
  h.step(6);
  assert.deepEqual(h.events, [[3, 2], [9, 1], [75, 2]]);
  checkInvariants(h.b);
});

test('a same-frame replacement keeps board priority but inherits no skipped checks', () => {
  const h = wave([{ col: 3 }, { col: 4 }]);
  h.b.on('skillStart', ({ unit }) => {
    if (h.b.tickCount === 3 && unit.uid === 1) {
      h.b.kill(unit);
      h.b.redeploy(unit);
    }
  });
  h.step(16);
  assert.deepEqual(h.events, [[3, 1], [9, 1], [15, 2]]);
  assert.equal(h.b.errorCount, 0);
  checkInvariants(h.b);
});

test('a timed cast starts at full duration and an explicit initial delay is honored', () => {
  const h = wave([{ col: 3, kind: 'duration', duration: 1 }], { flags: { startOpCooldown: 0.2 } });
  h.step(10);
  assert.deepEqual(h.events, [[9, 1]]);
  const s = h.at(0).skill;
  assert.equal(s.timeLeft, 1);
  h.step(29);
  assert.equal(s.active, true);
  h.step();
  assert.equal(s.active, false);
  checkInvariants(h.b);
});

test('natural SP that fills during ally updates waits for the next scan', () => {
  const h = wave([{ col: 3, spType: 'time', initSp: 0 }]);
  const sk = h.at(0).skill;
  h.step(3);
  sk.setSpTotal(sk.spCost - 0.01);
  h.step();
  assert.equal(sk.ready, true);
  assert.deepEqual(h.events, []);
  h.step(6);
  assert.deepEqual(h.events, [[9, 1]]);
  checkInvariants(h.b);
});

test('a pending next attack cannot spend a second charge or block a later operator', () => {
  const h = wave([{ col: 3, attack: {}, charges: 2 }, { col: 4, castIf: () => h.b.tickCount >= 69 }]);
  h.at(0).skill.addCharge(1);
  h.step(70);
  assert.deepEqual(h.events, [[3, 1], [69, 2]]);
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
