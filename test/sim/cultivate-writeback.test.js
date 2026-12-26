// test/sim/cultivate-writeback.test.js — V3.1.1 regular multiplayer card-level cultivation writeback.
// Run: node --test test/sim/cultivate-writeback.test.js

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { Battle } from '../../server/sim/Battle.js';
import { installContent } from '../../server/sim/content/index.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { unitInfo } from '../../server/sim/snapshot.js';
import { unitStatsEntry } from '../../shared/protocol.js';

after(() => { setGameData(null); resetData(); });

function regularBattle(units, opts = {}) {
  const version = opts.version ?? 'act3autochess@V3_1_1';
  const raw = getVersionData(version);
  setGameData(raw);
  const b = new Battle({
    kind: opts.kind ?? 'normal',
    modeId: opts.modeId ?? 'mode_multi_abyss',
    round: opts.round ?? 4,
    data: opts.data ?? new DataSource(raw),
    stageId: opts.stageId ?? 'act3autochess_m04',
    timeLimit: 30,
    autoFinish: false,
    players: [{
      playerId: 'p1', seat: 0, side: 'L', colOffset: 0,
      units,
      commandReserves: opts.commandReserves ?? [],
      bonds: opts.bonds ?? {},
    }],
    spawns: [],
    routes: [{ start: [9, 9], end: [9, 0], checkpoints: [] }],
  });
  installContent(b);
  if (opts.start !== false) b.start();
  return b;
}

const op = (b, id) => b.allyUnits.find((u) => u.defId === id && u.kind === 'op');

test('regular V3.1.1 writes rounded cultivated maxHp/atk/def back into integer base stats before deploy', () => {
  // Gravel elite without upgraded module: base stats 1512 HP / 430 ATK / 323 DEF / 0 RES.
  // Tier 2 (aceffect_char_3): ATK x1.1, DEF x1.05, maxHp x1.05 -> 473 / 339 / 1588.
  const b = regularBattle([
    { uid: 1, chessId: 'chess_char_2_06_b', moduleId: 'none', cultivate: 2, row: 10, col: 5 },
  ], { round: 13, start: false });
  const u = op(b, 'chess_char_2_06_b');
  assert.equal(u.cultivate, 2);
  assert.equal(u.cultMul, null);
  assert.deepEqual([u.base.maxHp, u.base.atk, u.base.def, u.base.res], [1588, 473, 339, 0]);
  assert.equal(u.hp, 1588, 'pre-deploy HP uses written-back integer maxHp');

  b.start();
  assert.equal(u.hp, 1588);
  assert.equal(u.s.maxHp, 1588);
  assert.equal(u.s.atk, 473);
  assert.equal(unitInfo(u).cultivate, 2);
  const entry = unitStatsEntry(u, u.s);
  assert.deepEqual([entry.base.maxHp, entry.base.atk, entry.base.def], [1588, 473, 339]);

  // Advance past Gravel S1 natural expiry (~241 updates after opening); final combat DEF stays exact float: 339 * 1.08 = 366.12.
  for (let i = 0; i < 260; i++) b.step();
  assert.ok(Math.abs(u.s.def - 366.12) < 1e-9, `expected 366.12 after S1 expiry, got ${u.s.def}`);
});

test('regular V3.1.1 matches single-precision Q32 multiplication and round-half-to-even (both even-down and odd-up)', () => {
  // Even-down / f32-below-.5:
  //   670 * f32(1.05) = 703.49994 -> 703 (not 704); 415 * f32(1.1) = 456.5 -> 456 (even, not 457);
  //   95 * f32(1.1) = 104.5 -> 104 (even, not 105); 1750 * f32(1.05) = 1837.4999 -> 1837 (not 1838).
  // Odd-up (.5 with odd integer part):
  //   1165 * f32(1.1) = 1281.5 -> 1282 (odd -> up); 525 * f32(1.1) = 577.5 -> 578 (odd -> up).
  const b = regularBattle([
    { uid: 1, chessId: 'chess_char_2_07_a', potential: 4, cultivate: 1, row: 10, col: 3 },
    { uid: 2, chessId: 'chess_char_1_07_a', cultivate: 3, row: 10, col: 4 },
    { uid: 3, chessId: 'chess_char_1_15_b', cultivate: 3, row: 10, col: 5 },
    { uid: 4, chessId: 'chess_char_1_05_a', cultivate: 2, row: 10, col: 6 },
    { uid: 5, chessId: 'chess_char_1_07_b', cultivate: 3, row: 10, col: 7 },
  ]);
  const u1 = op(b, 'chess_char_2_07_a');
  assert.equal(u1.base.atk, 703);
  assert.equal(u1.base.maxHp, 1174, 'tier 1 keeps maxHp unchanged (mul === 1)');
  assert.equal(op(b, 'chess_char_1_07_a').base.atk, 456);
  assert.equal(op(b, 'chess_char_1_07_a').base.maxHp, 1282);
  assert.equal(op(b, 'chess_char_1_15_b').base.def, 104);
  assert.equal(op(b, 'chess_char_1_05_a').base.maxHp, 1837);
  assert.equal(op(b, 'chess_char_1_07_b').base.atk, 578);
});

test('tier 0, zero base stats, RES preservation, and flat/percentage buff order', () => {
  const b = regularBattle([
    { uid: 1, chessId: 'chess_char_1_07_a', cultivate: 0, row: 10, col: 3 },
    { uid: 2, chessId: 'chess_char_1_07_a', cultivate: 2, row: 10, col: 4 },
    { uid: 3, chessId: 'chess_char_4_21_a', cultivate: 3, row: 10, col: 5 },
  ]);
  const [t0, t2] = b.allyUnits.filter((u) => u.defId === 'chess_char_1_07_a');
  const zeroDef = op(b, 'chess_char_4_21_a');
  assert.equal(t0.cultivate, 0);
  assert.equal(t0.cultMul, null);
  assert.deepEqual([t0.base.atk, t0.base.def, t0.base.maxHp], [415, 120, 1165]);
  assert.equal(zeroDef.base.def, 0, 'zero base DEF stays 0');
  assert.equal(zeroDef.base.res, zeroDef.def.stats.res, 'RES is not scaled by cultivation');

  // Tier 2 (1.1 / 1.05 / 1.05): 456 / 126 / 1223
  assert.deepEqual([t2.base.atk, t2.base.def, t2.base.maxHp], [456, 126, 1223]);
  // (126 + 101) * 1.5 = 340.5 (flat +101 is not scaled by 1.05; combat decimal preserved)
  b.addBuff(t2, { key: 'test:flat-pct', mods: { defFlat: 101, defPct: 0.5 }, duration: Infinity });
  assert.equal(t2.s.def, 340.5);
});

test('owned DIY picks, command reserves and Aegir devour use written-back bases; stand-ins, prototypes and tokens do not', () => {
  const b = regularBattle(
    [
      { uid: 1, chessId: 'chess_char_3_02_a', standIn: true, cultivate: 3, row: 10, col: 3 },
      { uid: 2, chessId: 'chess_char_6_diy1_a', diy: { charId: 'char_609_acguad' }, cultivate: 3, row: 10, col: 4 },
      { uid: 3, chessId: 'chess_char_6_diy1_a', diy: { charId: 'char_003_kalts', skillIndex: 0 }, potential: 1, cultivate: 3, row: 10, col: 5 },
    ],
    {
      commandReserves: [
        { uid: 4, chessId: 'chess_char_1_07_a', cultivate: 3, row: 10, col: 6, commandReserveFor: 1 },
      ],
    },
  );
  const standIn = b.allyUnits.find((u) => u.uid === 1);
  const proto = b.allyUnits.find((u) => u.uid === 2);
  const ownedDiy = b.allyUnits.find((u) => u.uid === 3);
  const reserve = b.allyUnits.find((u) => u.uid === 4);
  assert.equal(standIn.cultivate, null);
  assert.equal(standIn.cultMul, null);
  assert.equal(proto.cultivate, null);
  assert.equal(proto.cultMul, null);
  // Owned Kal'tsit pot 1: base ATK 392 -> 392 * f32(1.1) = 431.2 -> 431
  assert.equal(ownedDiy.cultivate, 3);
  assert.equal(ownedDiy.cultMul, null);
  assert.equal(ownedDiy.base.atk, 431);
  assert.equal(reserve.cultivate, 3);
  assert.equal(reserve.cultMul, null);
  assert.deepEqual([reserve.base.atk, reserve.base.def, reserve.base.maxHp], [456, 132, 1282]);

  // Aegir devour inherits victim's own written-back integer base ATK without re-scaling by marker cultivation.
  const egir = regularBattle(
    [
      { uid: 1, chessId: 'chess_char_3_11_a', cultivate: 3, row: 11, col: 5, dir: 'RIGHT' },
      { uid: 2, chessId: 'chess_char_3_10_a', cultivate: 1, row: 11, col: 6, dir: 'RIGHT' },
      { uid: 3, chessId: 'chess_char_4_10_a', cultivate: 0, row: 10, col: 5, dir: 'RIGHT' },
    ],
    { bonds: { egirShip: { count: 3, active: 1, layers: 0 } } },
  );
  const marker = egir.allyUnits.find((u) => u.uid === 1);
  const victim = egir.allyUnits.find((u) => u.uid === 2);
  for (let i = 0; i < 15; i++) egir.step();
  assert.equal(marker.findBuff('bond:egir:devour'), null);
  for (let i = 0; i < 9; i++) egir.step();
  assert.equal(egir.errorCount, 0);
  const devour = marker.findBuff('bond:egir:devour');
  assert.ok(devour && devour.mods.atkFinal === victim.base.atk, 'devour atkFinal equals victim written-back base ATK');
  assert.equal(marker.cultMul, null);
});

test('non-regular scopes stay on the existing cultMul path', () => {
  const cases = [
    ['round 14', { round: 14 }],
    ['solo mode', { modeId: 'mode_single_abyss' }],
    ['unite field', { kind: 'unite', round: 4 }],
    ['V3_1 version', { version: 'act3autochess@V3_1', round: 4 }],
  ];
  for (const [label, opts] of cases) {
    const b = regularBattle([{ uid: 1, chessId: 'chess_char_1_07_a', cultivate: 3, row: 10, col: 5 }], opts);
    const u = op(b, 'chess_char_1_07_a');
    assert.equal(u.base.atk, 415, `${label}: base ATK unchanged`);
    assert.deepEqual(u.cultMul, { atk: 1.1, def: 1.1, hp: 1.1 }, `${label}: keeps cultMul`);
  }
});
