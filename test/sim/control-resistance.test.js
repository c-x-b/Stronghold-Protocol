import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, chessRec, enemyRec, checkInvariants } from '../helpers/battleHarness.js';
import { DataSource, getDefaultSource } from '../../server/sim/simdata.js';

function setup(round = 3, massLevel = 1) {
  const config = { version: { id: 'act3autochess@V3_1_1' } };
  const data = new DataSource({ config, chess: { guard: chessRec({ id: 'guard', skill: null }) } }, getDefaultSource());
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round, autoFinish: false, content: 'none',
    units: [{ uid: 1, chessId: 'guard', row: 9, col: 6 }] });
  h.b.start();
  const e = h.spawn('enemy_test', { pos: [9, 6], def: enemyRec({ speed: 0, mass: massLevel }) });
  h.b.applyStatus(e, 'resist', { duration: 20, value: 0.5 });
  return { ...h, e };
}

test('automatic disarm, bind, levitation and sleep have no resistible flag', () => {
  for (const key of ['disarm', 'bind', 'levitate', 'sleep', 'stun', 'freeze']) {
    const { b, e } = setup();
    assert.ok(b.applyStatus(e, key, { duration: 4 }));
    assert.equal(e.findBuff(key).timeLeft, ['stun', 'freeze'].includes(key) ? 2 : 4, key);
    checkInvariants(b);
  }
});

test('weight still halves levitation and other rounds keep their resistance policy', () => {
  for (const [round, duration] of [[3, 2], [14, 1]]) {
    const { b, e } = setup(round, 4);
    assert.ok(b.applyStatus(e, 'levitate', { duration: 4 }));
    assert.equal(e.findBuff('levitate').timeLeft, duration);
  }
});

test('sleep breaks contact immediately and a reapplication starts with the full duration', () => {
  const { b, e } = setup();
  for (let i = 0; i < 2; i++) {
    assert.ok(b._checkBlock(e));
    b.applyStatus(e, 'sleep', { duration: 4 });
    assert.equal(e.blockedBy, null);
    assert.equal(e.findBuff('sleep').timeLeft, 4);
    b.removeBuff(e, 'sleep');
  }
  checkInvariants(b);
});
