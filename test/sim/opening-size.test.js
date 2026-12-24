import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

const data = getVersionData('act3autochess@V3_1_1');
after(() => { setGameData(null); resetData(); });

// Eight operators. Roberta's six devices and Catherine's two are optional board
// pieces. A placed Cherry No. 3 deploys with its owner, outside the token pass.
function board(count, reserve) {
  const ops = ['3_19', '3_19', '3_21', '1_02', '1_03', '1_05', '2_17', '1_09'];
  const units = ops.map((id, i) => ({
    uid: i + 1, kind: 'chess', chessId: 'chess_char_' + id + '_a', row: 12 - i % 4, col: 3 + Math.floor(i / 4),
  }));
  const machine = 'token_10018_robrta_mach', shield = 'token_10041_cathy_catsld';
  const tokens = [
    [3, shield, 12, 5], [3, shield, 10, 5],
    [1, machine, 9, 5], [1, machine, 12, 6], [1, machine, 11, 6],
    [2, machine, 10, 6], [2, machine, 9, 6], [2, machine, 12, 7],
    [7, 'token_10037_mitm_trshrb', 11, 5],
  ];
  for (const [ownerUid, tokenId, row, col] of tokens.slice(0, count - ops.length)) {
    units.push({ uid: units.length + 1, kind: 'token', tokenId, ownerUid, row, col });
  }
  const player = { playerId: 'p1', seat: 0, side: 'L', units: units.reverse(), bonds: {} };
  if (reserve) {
    player.commandMarks = [{ id: 1, uid: 4, tag: 'eff_band22' }];
    player.commandReserves = [{ uid: 18, kind: 'chess', chessId: 'chess_char_1_02_a', row: 9, col: 3, commandReserveFor: 4 }];
  }
  return player;
}

function opening(count, reserve, opts = {}) {
  setGameData(data);
  let updates = 0;
  const arrivals = [];
  const h = makeBattle({
    modeId: 'mode_multi_abyss', round: 6, stageId: 'act3autochess_m02', data: new DataSource(data),
    players: [board(count, reserve)], hooks: [], autoFinish: false, ...opts,
  });
  h.b.on('spGain', ({ unit, reason }) => { if (unit.uid === 1 && reason === 'time') updates++; });
  h.b.on('deploy', ({ unit }) => { if (unit.uid >= 1 && unit.uid <= 8) arrivals.push([unit.uid, updates]); });
  h.b.start();
  h.invariants();
  assert.equal(h.b.errorCount, 0);
  return { ...h, arrivals };
}

test('an off-board command reserve never shortens the wait between opening deployments', () => {
  // 2.6 seconds divided by N + 1, capped at 0.15s. The rounded wait
  // changes from five updates to four when the 17th board piece is placed.
  for (const [count, gap] of [[15, 5], [16, 5], [17, 4]]) for (const reserve of [false, true]) {
    const { b, unit, arrivals, invariants } = opening(count, reserve);
    assert.deepEqual(arrivals, Array.from({ length: 8 }, (_, i) => [i + 1, gap * i]));
    assert.equal(unit(1)._openingBlock.updates, 79);
    assert.equal(unit(8)._openingBlock.updates, 79 - 7 * gap);
    if (count === 17) assert.equal(unit(17).deferDeploy, true);
    if (reserve) {
      assert.equal(unit(18).deployed, false);
      b.dealDamage({ source: null, target: unit(4), type: 'true', amount: 10 });
      assert.equal(unit(18).deployed, true);
      assert.equal(unit(18)._openingBlock, undefined);
    }
    invariants();
    assert.equal(b.errorCount, 0);
  }
});

test('the same board and reserves keep the prior deployment path outside regular fields', () => {
  const old = new DataSource({ ...data, config: { ...data.config, version: { ...data.config.version, id: 'act3autochess@V3_1' } } });
  for (const opts of [{ data: old }, { modeId: 'mode_multi_normal' }, { round: 14 }]) {
    const { unit, arrivals } = opening(16, true, opts);
    assert.deepEqual(arrivals, Array.from({ length: 8 }, (_, i) => [i + 1, 0]));
    assert.equal(unit(8)._openingBlock, undefined);
    assert.equal(unit(18).deployed, false);
  }
});
