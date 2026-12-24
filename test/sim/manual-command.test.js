import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ version = 'act3autochess@V3_1_1', front = true, split = false, manualMark = false, ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const op = (uid, id, row) => ({ uid, kind: 'chess', chessId: 'chess_char_1_' + id + '_a', row, col: 3, dir: 'RIGHT' });
  const row = front ? 11 : 10;
  const players = [{
    playerId: 'p1', seat: 0, side: 'L', bonds: {}, bandId: 'band_breakaway',
    units: [op(1, manualMark ? '02' : '05', row), op(2, '03', front ? 10 : 11)],
    commandMarks: [{ id: 1, uid: 1, tag: 'eff_band22' }],
    commandReserves: [{ ...op(3, '02', row), commandReserveFor: 1 }],
  }];
  if (split) players.push({ playerId: 'p2', seat: 1, side: 'L', bonds: {}, units: [op(4, '03', 9)] });
  const h = makeBattle({
    modeId: 'mode_multi_abyss', round: 6, stageId: 'act3autochess_m04', data: new DataSource(data),
    players, hooks: [], autoFinish: false, ...opts,
  });
  const starts = [];
  h.b.on('skillStart', ({ unit }) => starts.push([h.b.tickCount, unit.uid]));
  h.b.start();
  const hit = () => h.b.dealDamage({ source: null, target: h.unit(1), type: 'true', amount: 10 });
  const target = (uid) => h.spawn('enemy_1046_agent', {
    pos: [h.unit(uid).tileR, 4], mods: { speedMul: 0, hpMul: 100 },
  });
  const check = () => { h.invariants(); assert.equal(h.b.errorCount, 0); };
  return { ...h, starts, hit, target, check };
}

test('a Breakaway swap appends the reserve after existing operators regardless of the marked tile', () => {
  for (const front of [true, false]) {
    const h = field({ front });
    const allies = h.b.allyUnits.slice();
    h.step(10);
    h.hit();
    assert.equal(h.unit(1).removed, true);
    assert.equal(h.unit(3).deployed, true);
    assert.deepEqual(h.b.allyUnits, allies);
    // Both must be fully charged before either sees a target.
    h.step(1190);
    for (const id of [2, 3]) {
      assert.equal(h.unit(id).skill.ready, true);
      h.target(id);
    }
    h.step(3);
    assert.deepEqual(h.starts, []);
    h.step();
    assert.deepEqual(h.starts, [[1203, 2]]);
    h.step(6);
    assert.deepEqual(h.starts, [[1203, 2], [1209, 3]]);
    assert.equal(h.unit(2).skill._skipChecks, 9);
    h.check();
  }
});

test('a failed check reaches the reserve and an earlier success leaves the skipped suffix untouched', () => {
  const h = field({ split: true });
  h.step(21);
  h.hit();
  for (const id of [2, 3, 4]) h.unit(id).skill.addCharge(1);
  h.target(3);
  h.target(4);
  h.step();
  assert.deepEqual(h.starts, [[21, 3], [21, 4]]);
  assert.equal(h.unit(2).skill.ready, true);
  h.target(2);
  h.step(6);
  assert.deepEqual(h.starts, [[21, 3], [21, 4], [27, 2]]);
  assert.equal(h.unit(3).skill._skipChecks, 10);
  assert.equal(h.unit(4).skill._skipChecks, 9);
  h.check();
});

test('a swap inside a successful cast ends that scan and does not transfer skipped checks', () => {
  const h = field({ manualMark: true });
  h.step(21);
  for (const id of [1, 2]) {
    h.unit(id).skill.addCharge(1);
    h.target(id);
  }
  h.b.on('skillStart', ({ unit }) => {
    if (unit.uid === 1) {
      h.hit();
      h.unit(3).skill.addCharge(1);
    }
  });
  h.step();
  assert.deepEqual(h.starts, [[21, 1]]);
  assert.equal(h.unit(1).removed, true);
  assert.equal(h.unit(3).skill.ready, true);
  assert.equal(h.unit(3).skill._skipChecks, 0);
  h.step(12);
  assert.deepEqual(h.starts, [[21, 1], [27, 2], [33, 3]]);
  h.check();
});

test('a failed command deployment and an ordinary redeployment leave the manual order alone', () => {
  const h = field();
  const prior = [...h.b._operationOrder[0]];
  h.b.retreat(h.unit(1));
  assert.ok(h.b.redeploy(h.unit(1)));
  assert.deepEqual(h.b._operationOrder[0], prior);
  assert.ok(h.b.relocate(h.unit(1), 11, 5));
  assert.ok(h.b.relocate(h.unit(2), 11, 3));
  h.hit();
  assert.equal(h.unit(3).deployed, false);
  assert.deepEqual(h.b._operationOrder[0], prior);
  h.check();
});

test('a Breakaway swap outside regular fields does not introduce manual scans', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }, { round: 14 }]) {
    const h = field(opts);
    h.hit();
    assert.equal(h.unit(3).deployed, true);
    assert.equal(h.unit(3).skill.usesManualChecks, false);
    assert.equal(h.b._operationOrder, undefined);
    h.check();
  }
});
