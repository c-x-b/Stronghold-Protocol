import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', dir = 'RIGHT', row = 10, col = 5, round = 8, reserve = false } = {}) {
  const chess = { op: chessRec({ id: 'op', skill: null }) };
  const raw = { ...getVersionData('act3autochess@V3_1_1'), chess };
  setGameData(raw);
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round, autoFinish: false,
    units: [
      { uid: 1, chessId: 'op', row: 10, col: 4, dir, items: ['chess_item_3_05_e_' + grade] },
      { uid: 2, chessId: 'op', row, col, ...(reserve ? { commandReserveFor: 1 } : {}) },
    ] });
  const { b } = h;
  b.start();
  return { ...h, u: h.unit(1), other: h.unit(2), check() { h.invariants(); assert.equal(b.errorCount, 0); } };
}

test('Goliath samples later registrations at normal mode start without refilling or stacking', () => {
  for (const [grade, free, blocked] of [['a', 2800, 2500], ['b', 3400, 2900]]) {
    const { b, u, other, step, check } = field({ grade });
    assert.ok(other.deployed);
    assert.equal(u.s.maxHp, free);
    u.hp = free / 2;
    step(14);
    assert.equal(u.s.maxHp, free);
    step();
    assert.equal(u.s.maxHp, blocked);
    assert.equal(u.hp, blocked / 2);
    b.emit('normalModeStart', {});
    assert.equal(u.s.maxHp, blocked);
    assert.equal(u.hp, blocked / 2);
    check();
  }
});

test('a registered operator in front counts immediately and only its current position counts at mode change', () => {
  const { b, u, other, step, check } = field({ dir: 'LEFT', col: 3 });
  assert.equal(u.s.maxHp, 2500);
  assert.ok(b.relocate(other, 11, 3));
  u.hp = 1250;
  step(15);
  assert.equal(u.s.maxHp, 2800);
  assert.ok(Math.abs(u.hp - 1400) < 1e-9);
  assert.ok(b.relocate(other, 10, 3));
  step();
  assert.equal(u.s.maxHp, 2800);
  check();
});

test('the downward-facing holder samples its new tile at mode change, not on a move', () => {
  const { b, u, step, check } = field({ dir: 'DOWN' });
  assert.equal(u.s.maxHp, 2800);
  assert.ok(b.moveRedeploy(u, 11, 5));
  assert.equal(u.s.maxHp, 2800);
  step(15);
  assert.equal(u.s.maxHp, 2500);
  assert.ok(b.moveRedeploy(u, 11, 4));
  assert.equal(u.s.maxHp, 2500);
  b.retreat(u);
  assert.ok(b.redeploy(u, { free: true }));
  assert.equal(u.s.maxHp, 2800);
  check();
});

test('the front tile ignores reserves and tokens, and a fallen owner receives no extra buff', () => {
  const { b, u, other, step, check } = field({ reserve: true });
  assert.ok(!other.deployed);
  assert.ok(b.spawnToken(u, 'token_10022_kazema_shadow', 10, 5));
  step(15);
  assert.equal(u.s.maxHp, 2800);
  b.kill(u);
  b.emit('normalModeStart', {});
  assert.equal(u.s.maxHp, 2500);
  check();
});

test('other rounds retain planned opening occupancy and ignore mode changes', () => {
  const { b, u, other, check } = field({ round: 14 });
  assert.equal(u.s.maxHp, 2500);
  assert.ok(b.relocate(other, 11, 5));
  b.emit('normalModeStart', {});
  assert.equal(u.s.maxHp, 2500);
  check();
});
