import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });
const labels = ['victoriaShip', 'steadShip'];

function field({ grade = 'a', bonds = labels, teammates = [], cost = 100, ...opts } = {}) {
  const chess = {};
  const op = (uid, ids) => {
    const id = 'op' + uid;
    chess[id] = chessRec({ id, bonds: ids, skill: { spCost: cost, spType: 'INCREASE_WHEN_ATTACK' } });
    return { uid, chessId: id, row: 10, col: uid + 2 };
  };
  const units = [{ ...op(1, bonds), items: ['chess_item_3_04_e_' + grade] },
    ...teammates.map((tags, i) => op(i + 2, tags))];
  const reserve = { ...op(8, labels), row: 11, col: 5, commandReserveFor: 2 };
  const other = { ...op(9, labels), row: 11, col: 6, abs: true };
  const raw = { ...getVersionData('act3autochess@V3_1_1'), chess };
  setGameData(raw);
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 8, autoFinish: false,
    players: [
      { playerId: 'p1', seat: 0, side: 'L', units: [...units, reserve] },
      { playerId: 'p2', seat: 1, side: 'L', units: [other] },
    ], ...opts });
  const { b } = h;
  const requests = [];
  b.on('spGain', c => { if (c.unit.uid === 1 && c.reason === 'item') requests.push(c.amount); });
  b.start();
  const u = h.unit(1);
  const restart = () => { b.retreat(u); assert.ok(b.redeploy(u, { free: true })); };
  return { ...h, u, requests, restart, check() { h.invariants(); assert.equal(b.errorCount, 0); } };
}

test('rations count self only with a matching label, without an active bond, and respect SP caps', () => {
  for (const [grade, each] of [['a', 3], ['b', 6]]) {
    for (const bonds of [[], labels]) {
      const { u, requests, check } = field({ grade, bonds, cost: 4 });
      assert.deepEqual(requests, bonds.length ? [each] : []);
      assert.equal(u.skill.spTotal, bonds.length ? Math.min(4, each) : 0);
      check();
    }
  }
});

test('pending and downed operators count once, hand reserves, other seats and removed pieces do not', () => {
  const { b, requests, restart, unit, check } = field({ teammates: [labels, labels.slice(0, 1), labels, labels, ['other']] });
  assert.deepEqual(requests, [15]);
  assert.equal(unit(8).deployed, false);
  assert.equal(unit(9).deployed, true);
  const token = b.spawnToken(unit(1), 'token_10022_kazema_shadow', 11, 4);
  assert.ok(token);
  token.def = { ...token.def, bonds: labels };
  b.kill(unit(2));
  assert.ok(b.isDown(unit(2)));
  restart();
  assert.deepEqual(requests, [15, 15]);
  b.retreat(unit(3), { permanent: true });
  restart();
  assert.equal(requests.at(-1), 12);
  const reserve = unit(8);
  reserve.deferDeploy = false;
  assert.ok(b.redeploy(reserve, { free: true }));
  assert.equal(reserve.commandReserveFor, 2);
  restart();
  assert.equal(requests.at(-1), 15);
  check();
});

test('an SP callback replacing the wearer cannot transfer the old deployment’s gain', () => {
  const { b, u, restart, requests, check } = field();
  let swapped = false;
  b.on('spGain', c => {
    if (c.reason === 'item' && !swapped) { swapped = true; restart(); }
  }, { once: true });
  restart();
  assert.deepEqual(requests, [3, 3, 3]);
  assert.equal(u.skill.spTotal, 3);
  check();
});

test('other modes retain the unconditional self count', () => {
  const { requests, check } = field({ bonds: [], modeId: 'mode_multi_normal' });
  assert.deepEqual(requests, [3]);
  check();
});
