import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { fieldBenchEntry } from '../../server/sim/content/support/bench.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

const cuttle = 'chess_char_2_23_a', gold = 'chess_char_2_23_b';
const ghost = 'chess_char_1_03_a', skadi = 'chess_char_3_11_a', ulpia = 'chess_char_5_10_a';
const other = 'chess_char_2_22_a', bard = 'chess_char_6_03_a';
const card = (uid, chessId = cuttle, potential = 4) => ({ kind: 'chess', uid, chessId, potential });
const board = (entry, col, row = 10) => ({ ...entry, row, col, dir: 'RIGHT' });

function field({ units = [board(card(1, ghost), 3)], bench = [], version = 'act3autochess@V3_1_1',
  bonds = {}, contentInfo = {}, second = [], ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({
    data, modeId: 'mode_multi_abyss', round: 12, autoFinish: false, hooks: [], ...opts,
    players: [{ playerId: 'p1', units, bench, bonds, contentInfo }, ...second],
  });
  const { b } = h;
  const byUid = uid => b.allyUnits.find(u => u.uid === uid);
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, byUid, check };
}

function bonus(u, n) {
  assert.equal(u.findBuff('cuttle:abyss')?.mods.aspd ?? 0, n);
  assert.equal(u.buffs.filter(b => b.key === 'cuttle:abyss').length, n ? 1 : 0);
}

test('Deep Sea Instinct stacks by card on the board and bench, including the source itself', () => {
  for (const [active, held, n] of [[0, 0, 0], [0, 1, 6], [0, 2, 12], [1, 1, 12], [2, 0, 12]]) {
    const { b, byUid, check } = field({
      units: [board(card(1, ghost), 3), board(card(2, other), 4),
        ...Array.from({ length: active }, (_, i) => board(card(11 + i), 5 + i))],
      bench: Array.from({ length: held }, (_, i) => card(21 + i)),
    });
    b.start();
    for (const u of b.allyUnits) {
      const expected = u.uid === 2 ? 0 : n;
      bonus(u, expected);
      assert.equal(u.s.aspd, 100 + expected);
    }
    if (active) {
      b.retreat(byUid(11));
      for (let i = 0; i < 20; i++) b.step();
      bonus(byUid(1), n);
      assert.ok(b.redeploy(byUid(11), { free: true }));
      bonus(byUid(11), n);
      bonus(byUid(1), n);
    }
    check();
  }
});

test('each UID contributes its own promotion and potential once, without borrowing a board loadout', () => {
  const { b, byUid, check } = field({
    units: [board(card(1, ghost), 3), board(card(2), 4), board(card(3, gold), 5)],
    bench: [card(2), card(3, gold), card(4, cuttle, 5), card(5, gold, 5)],
  });
  b.start();
  bonus(byUid(1), 6 + 12 + 8 + 14);
  const h = field({
    units: [board(card(1, ghost), 3), board(card(2), 4)],
    bench: [{ uid: 3, kind: 'chess', chessId: cuttle }],
  });
  h.b.start();
  bonus(h.byUid(1), 6 + 8); // omitted potential uses the game's default
  h.check();
  check();
});

test('the total is installed before the first devour and survives the loss of both sources', () => {
  const { b, byUid, check } = field({
    units: [board(card(1, ghost), 3), board(card(2), 4), board(card(3), 5)],
    bonds: { egirShip: { count: 3, active: true, tier: 1, layers: 0 } },
  });
  const seen = [];
  b.on('death', ({ unit }) => seen.push([unit.uid, byUid(1).s.aspd]));
  b.start();
  for (let i = 0; i < 16; i++) b.step();
  assert.deepEqual(seen.sort((a, b) => a[0] - b[0]), [[2, 112], [3, 112]]);
  assert.equal(byUid(2).alive || byUid(3).alive, false);
  bonus(byUid(1), 12);
  check();
});

test('a later Abyssal Hunter gets the original total once, including a bench source and redeployment', () => {
  const source = card(11), target = card(12, ulpia);
  const { b, byUid, check } = field({
    units: [board(card(1, ghost), 3), board(card(2, other), 4), board(card(3, other), 5)],
    bench: [source, target],
  });
  b.start();
  for (const [uid, piece] of [[2, source], [3, target]]) {
    const out = byUid(uid);
    b.retreat(out, { permanent: true });
    const late = fieldBenchEntry(b, out, piece);
    assert.ok(late?.alive);
    bonus(late, 6);
    b.kill(late);
    assert.ok(b.redeploy(late, { free: true }));
    bonus(late, 6);
    bonus(byUid(1), 6);
  }
  check();
});

test('only real same-seat sources and Abyssal Hunters count, with no cross-seat summary', () => {
  const { b, byUid, check } = field({
    units: [board(card(1, ghost), 3), board({ ...card(2, skadi), standIn: true }, 4),
      board(card(3, bard), 5), board({ ...card(4), standIn: true }, 6)],
    bench: [card(11), { ...card(12), standIn: true }],
    contentInfo: { deckCarriers: [card(15, gold)] },
    second: [{ playerId: 'p2', units: [board(card(21, ghost), 8)], bench: [card(11, gold)] }],
  });
  b.start();
  assert.notEqual(byUid(2).def.charId, 'char_263_skadi');
  bonus(byUid(1), 6);
  bonus(byUid(2), 0);
  bonus(byUid(3), 0);
  bonus(byUid(4), 0);
  bonus(byUid(21), 12);
  check();
});

test('outside regular V3_1_1 fields, the bench stays out of the previous talent', () => {
  for (const opts of [{ version: 'act3autochess@V3_1', bench: [card(11, 'chess_char_2_24_a')] },
    { round: 14 }, { modeId: 'mode_multi_normal' }, { kind: 'unite' }]) {
    const { b, byUid, check } = field({ bench: [card(11)], ...opts });
    b.start();
    bonus(byUid(1), 0);
    check();
  }
});
