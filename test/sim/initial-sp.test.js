import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chessRec, makeBattle, checkInvariants } from '../helpers/battleHarness.js';
import { DataSource, getDefaultSource } from '../../server/sim/simdata.js';

const current = 'act3autochess@V3_1_1';
const modeId = 'mode_multi_abyss';
const [time, attack, hurt] = ['INCREASE_WITH_TIME', 'INCREASE_WHEN_ATTACK', 'INCREASE_WHEN_TAKEN_DAMAGE'];
function wave({ version = current, round = 4, units, setup, ...opts } = {}) {
  const rows = units ?? [{ row: 10, col: 4 }];
  const chess = {}, entries = rows.map(({ row, col, spType = time, rate = 1, skill, ...unit }, j) => {
    const id = 'sp_test_' + j;
    chess[id] = chessRec({ id, skill: { spCost: 40, initSp: 4, spType, ...skill }, stats: { spRecovery: rate } });
    return { chessId: id, row, col, uid: j + 1, ...unit };
  });
  const data = new DataSource({ config: { version: { id: version } }, chess }, getDefaultSource());
  const h = makeBattle({ modeId, round, data, units: entries, setup, autoFinish: false, ...opts });
  h.b.start();
  assert.equal(h.b.errorCount, 0);
  return h;
}
function sp(h, j, expected) {
  const actual = h.unit('sp_test_' + j).skill.spTotal;
  assert.ok(Math.abs(actual - expected) < 1e-8, 'slot ' + j + ': ' + actual + ' vs ' + expected);
}

test('regular multiplayer: initial natural SP follows column and row order, including non-time operators in the count', () => {
  const h = wave({ units: [
    { row: 10, col: 8, skill: { initSp: 5 } }, { row: 11, col: 6 }, { row: 12, col: 6 },
    { row: 9, col: 4, spType: attack }, { row: 9, col: 6 }, { row: 10, col: 9, spType: hurt },
  ] });
  sp(h, 0, 5 + 53 / 30);
  sp(h, 1, 4 + 63 / 30);
  sp(h, 2, 4 + 68 / 30);
  sp(h, 3, 4);
  sp(h, 4, 4 + 58 / 30);
  sp(h, 5, 4);
  assert.equal(h.b.tickCount, 0);
  assert.equal(h.b.time, 0);
  assert.equal(h.hooksOf('skillStart').length, 0);
  const dp = h.b.players[0].dp;
  h.b.start();
  assert.equal(h.b.players[0].dp, dp);
  sp(h, 2, 4 + 68 / 30);
  h.step();
  sp(h, 2, 4 + 69 / 30);
  checkInvariants(h.b);
});

test('the update that unlocks DP still counts for natural SP, exactly once before tick zero', () => {
  const h = wave({ round: 2, units: [
    { row: 10, col: 3, spType: attack }, { row: 10, col: 4, spType: hurt },
    { row: 10, col: 5, skill: { initSp: 4, spCost: 6 } },
  ] });
  const skill = h.unit('sp_test_2').skill;
  // Deployed ten updates after the first operator. The unlock follows update 67.
  sp(h, 2, 4 + 57 / 30);
  assert.equal(h.b.tickCount, 0);
  h.step(2);
  assert.equal(skill.ready, false);
  h.step();
  assert.equal(skill.ready, true);
  assert.equal(skill.activations, 0);
});

test('opening recovery respects round, rate, time gain hooks, charge rollover and the cap', () => {
  let ticks = 0;
  const h = wave({ round: 1, units: [
    { row: 10, col: 3, rate: 1.5 }, { row: 10, col: 4, skill: { spCost: 5, maxChargeTime: 2 } },
    { row: 10, col: 5, skill: { spCost: 5 } }, { row: 10, col: 6 },
  ], setup(b) {
    b.on('spGain', (v) => {
      if (v.unit.uid === 4 && v.reason === 'time') { ticks++; v.amount *= 0.5; }
    });
  } });
  sp(h, 0, 4 + 64 * 1.5 / 30);
  sp(h, 1, 4 + 59 / 30);
  assert.equal(h.unit('sp_test_1').skill.charges, 1);
  sp(h, 2, 5);
  assert.equal(ticks, 49);
  sp(h, 3, 4 + 49 * 0.5 / 30);
  sp(wave({ round: 13 }), 0, 4 + 100 / 30);
});

test('no natural SP through an initial lock, no charge on a second deployment, and no countdown on the battle clock', () => {
  const h = wave({ units: [{ row: 10, col: 4 }, { row: 10, col: 5 }], setup(b) {
    b.on('deploy', ({ unit, initial }) => {
      if (initial && unit.uid === 1) b.addBuff(unit, { key: 'held', flags: { noSp: true }, duration: 1 });
    });
  } });
  const u = h.unit('sp_test_1');
  sp(h, 0, 4);
  sp(h, 1, 4 + 68 / 30);
  assert.ok(h.unit('sp_test_0').findBuff('held'));
  h.b.kill(u);
  assert.ok(h.b.redeploy(u));
  sp(h, 1, 4);
});

test('initial SP is unchanged outside the observed mode, version and rounds', () => {
  for (const opts of [{ round: 0 }, { round: 14 }, { round: 1.5 }, { kind: 'unite' }, { kind: 'boss' }, { kind: 'hidden' },
    { modeId: 'mode_multi_normal' }, { modeId: 'mode_single_abyss' }, { version: 'act3autochess@V3_1' },
    { version: 'act2autochess' }, { version: 'act1autochess' }]) sp(wave(opts), 0, 4);
});

test('opening operator order ignores an intervening token and a failed deployment', () => {
  let token;
  const h = wave({ units: [
    { row: 10, col: 4 }, { row: 10, col: 4 }, { row: 10, col: 6 },
  ], setup(b) {
    b.on('deploy', ({ unit, initial }) => {
      if (initial && unit.uid === 1) token = b.spawnToken(unit, 'token_10028_vigil_wolf', 12, 4, {
        def: { name: 'opening token', stats: { maxHp: 1000, atk: 0, blockCnt: 0 } },
      });
    });
  } });
  assert.ok(token?.deployed);
  assert.equal(h.unit('sp_test_1').deployed, false);
  sp(h, 0, 4 + 73 / 30);
  sp(h, 2, 4 + 68 / 30);
});

test('the board size includes summon pieces but a failed deployment adds no wait', () => {
  for (const count of [13, 14]) {
    let elapsed = 0, onArrival;
    const units = [{ row: 12, col: 3 }, { row: 12, col: 3 }, { row: 11, col: 3 }];
    for (let i = 0; i < count - 3; i++) units.push({
      kind: 'token', ownerUid: 1, row: 12 - i % 4, col: 4 + Math.floor(i / 4),
      def: { name: 'board token', stats: { maxHp: 100, atk: 0, blockCnt: 0 } },
    });
    const h = wave({ round: 1, units, setup(b) {
      b.on('spGain', (v) => { if (v.unit.uid === 1 && v.reason === 'time') elapsed++; });
      b.on('deploy', ({ unit }) => { if (unit.uid === 3) onArrival = elapsed; });
    } });
    const gap = count === 13 ? 5 : 4;
    assert.equal(h.unit('sp_test_1').deployed, false);
    assert.equal(onArrival, gap);
    assert.equal(elapsed, 64);
    sp(h, 2, 4 + (64 - gap) / 30);
  }
});

test('later deploy hooks affect only subsequent opening updates', () => {
  const observations = [];
  const h = wave({ round: 2, units: [{ row: 11, col: 4 }, { row: 10, col: 4 }], setup(b) {
    b.on('spGain', (v) => { if (v.reason === 'time') observations.push(v.unit.uid); });
    b.on('deploy', ({ unit }) => {
      if (unit.uid === 2) b.on('spGain', (v) => { if (v.unit.uid === 1) v.amount = 0; });
    });
  } });
  assert.deepEqual(observations.slice(0, 9), [1, 1, 1, 1, 1, 1, 2, 1, 2]);
  sp(h, 0, 4 + 5 / 30);
  sp(h, 1, 4 + 62 / 30);
});

test('a deployment skill holds SP including the tick of interruption, and its timer is not advanced', () => {
  for (const interrupt of [false, true]) {
    const h = wave({
      units: [{ row: 10, col: 4, skill: { initSp: 4, spCost: 4 } }],
      kits: { sp_test_0: () => ({ skill: { kind: 'duration', activateOnDeploy: true, duration: 4, trigger: 'NEVER' } }) },
      setup(b) {
        if (interrupt) b.on('deploy', ({ unit }) => unit.skill.end('interrupted'));
      },
    });
    const sk = h.unit('sp_test_0').skill;
    assert.equal(sk.active, !interrupt);
    assert.equal(sk.activations, 1);
    if (!interrupt) assert.equal(sk.timeLeft, 4);
    sp(h, 0, 0);
    h.step();
    sp(h, 0, 0);
    h.step();
    sp(h, 0, interrupt ? 1 / 30 : 0);
  }
});

test('carry is preserved and a non-lethal retreat stops opening recovery', () => {
  let recovered = 0;
  const h = wave({
    units: [{ row: 10, col: 4, carryState: { sp: 7 } }, { row: 10, col: 5 }, { row: 10, col: 6 }],
    setup(b) {
      b.on('spGain', (c) => {
        if (c.unit.uid !== 2 || c.reason !== 'time') return;
        if (++recovered === 3) {
          c.amount = 0;
          b.retreat(c.unit);
        }
      });
    },
  });
  assert.equal(recovered, 3);
  assert.equal(h.unit('sp_test_1').deployed, false);
  sp(h, 0, 7);
  sp(h, 2, 4 + 63 / 30);
});

test('full SP from the countdown cannot start a skill until the first regular combat check', () => {
  const h = wave({
    units: [{ row: 10, col: 4, skill: { initSp: 4, spCost: 5, skillType: 'AUTO' } }],
    kits: { sp_test_0: () => ({ skill: { kind: 'duration', trigger: 'SP_FULL' } }) },
  });
  const sk = h.unit('sp_test_0').skill;
  assert.equal(sk.ready, true);
  assert.equal(sk.activations, 0);
  h.step();
  assert.equal(sk.activations, 1);
});

test('battleStart sees each opening charge once, including an operator with only carried HP', () => {
  let seen;
  const h = wave({
    units: [{ row: 10, col: 4, carryState: { hpPct: 0.5 } }],
    setup(b) {
      b.on('battleStart', () => { seen = b.allyUnits[0].skill.spTotal; });
    },
  });
  sp(h, 0, 4 + 73 / 30);
  assert.equal(seen, h.unit('sp_test_0').skill.spTotal);
  assert.equal(h.unit('sp_test_0').hpRatio, 0.5);
});

test('a replacement during an opening gain inherits neither that tick nor the remaining recovery', () => {
  let gains = 0;
  const h = wave({
    units: [{ row: 10, col: 4 }, { row: 10, col: 5 }],
    setup(b) {
      b.on('spGain', (c) => {
        if (c.reason !== 'time' || ++gains !== 2) return;
        for (const u of b.allyUnits) {
          b.kill(u);
          b.redeploy(u);
        }
      });
    },
  });
  assert.equal(gains, 2);
  for (const u of h.b.allyUnits) assert.ok(u.alive && u.deployed);
  sp(h, 0, 4);
  sp(h, 1, 4);
});
