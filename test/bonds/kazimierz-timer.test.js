import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { gainLayers, setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

const raw = getVersionData('act3autochess@V3_1_1');
after(() => { setGameData(null); resetData(); });
const member = chessRec({ id: 'member', bonds: ['kazimierzShip'], stats: { atk: 100 }, skill: null });
const other = chessRec({ id: 'other', stats: { atk: 100 }, skill: null });
const close = (u, atk) => assert.ok(Math.abs(u.s.atk - atk) < 1e-8, u.s.atk + ' vs ' + atk);

function field({ version = raw.config.version.id, layers = 150, count = 1, ...opts } = {}) {
  const data = { ...raw, config: { ...raw.config, version: { id: version } }, chess: { member, other } };
  setGameData(data);
  const units = Array.from({ length: count }, (_, i) => ({ uid: 1 + i, chessId: 'member', row: 10, col: 2 + i }));
  const h = makeBattle({
    data, units, modeId: 'mode_multi_abyss', round: 13, autoFinish: false,
    bonds: { kazimierzShip: { count: 3, active: true, layers } }, ...opts,
  });
  h.b.start();
  assert.equal(h.b.errorCount, 0);
  const add = (uid, id = 'other') => h.b.spawnOperator('p1', id, 11, uid, { uid });
  return { ...h, u: h.unit(1), add };
}

test('an unrelated deployment after update 29 changes neither holder until each reaches 30', () => {
  const { b, u, step, add, invariants } = field();
  close(u, 120);
  b.retreat(u, { reason: 'raid' });
  assert.ok(b.redeploy(u, { free: true, keepSp: true, tile: [9, 2] }));
  close(u, 100);
  step(5);
  const later = add(2, 'member');
  close(later, 100);
  step(24);
  close(u, 140);
  close(later, 160);
  const outsider = add(3);
  close(outsider, 100);
  close(u, 140);
  close(later, 160);
  step();
  close(u, 180);
  close(later, 160);
  step(4);
  close(later, 160);
  step();
  close(later, 180);
  close(outsider, 100);
  invariants();
});

test('holders keep their preparation phase and a birth just after a pulse waits for the following one', () => {
  const { u, unit, add, step } = field({ count: 2 });
  const v = unit(2);
  assert.deepEqual([u._openingBlock.updates, v._openingBlock.updates], [100, 95]);
  add(3);
  step(19);
  close(u, 140);
  close(v, 140);
  step();
  close(u, 160);
  close(v, 140);
  add(4);
  step(5);
  close(u, 160);
  close(v, 180);
  step(24);
  close(u, 160);
  step();
  close(u, 180);
});

test('a layers-only increase lifts the personal cap on the next read, even when stunned', () => {
  const { b, u, step } = field({ count: 3, layers: 0 });
  close(u, 150);
  b.applyStatus(u, 'stun', { duration: 2 });
  assert.equal(gainLayers(b, { playerId: 'p1', bonds: 'kazimierzShip', n: 15 }), 15);
  step(19);
  close(u, 150);
  step();
  close(u, 160);
});

test('moving without losing the buff neither adds a birth nor resets its current phase', () => {
  const { b, u, add, step } = field();
  add(2);
  step(19);
  assert.ok(b.moveRedeploy(u, 10, 6));
  close(u, 120);
  step();
  close(u, 140);
  assert.equal(u.buffs.filter(bf => bf.key === 'bond:kazimierz').length, 1);
});

test('untargetable at attachment is excluded; a new deployment is eligible again', () => {
  const { b, u, unit, step } = field({ count: 2, setup(b) {
    b.on('deploy', ({ unit, initial }) => {
      if (initial && unit.uid === 2) b.addBuff(unit, { key: 'hidden', flags: { untargetable: true } });
    }, { priority: 100 });
  } });
  const v = unit(2);
  close(u, 120);
  close(v, 100);
  b.removeBuff(v, 'hidden');
  step(30);
  close(v, 100);
  b.retreat(v);
  assert.ok(b.redeploy(v, { free: true }));
  step();
  close(v, 140);
  close(u, 120);
});

test('outside this effect and ruleset the deployment still updates the team immediately', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_multi_normal' },
    { kind: 'unite' }, { players: [{
      playerId: 'p1', seat: 0, side: 'L', colOffset: 0,
      units: [{ uid: 1, chessId: 'member', row: 10, col: 2 }],
      bonds: { kazimierzShip: { count: 3, active: true, layers: 150 } },
      bondEffectOverrides: { bondeffect_kazimierz_2: 'bondeffect_kazimierz' },
    }] }]) {
    const { u, add } = field(opts);
    assert.equal(u._bondPolls, undefined);
    const before = u.s.atk;
    add(2);
    assert.ok(u.s.atk > before);
  }
});
