import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { gainLayers, setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

const raw = getVersionData('act3autochess@V3_1_1');
after(() => { setGameData(null); resetData(); });
const member = chessRec({ id: 'member', skill: null, bonds: ['skillfulShip'] });
const ally = chessRec({ id: 'ally', skill: null });
const gain = b => gainLayers(b, { playerId: 'p1', bonds: 'skillfulShip', n: 1, reason: 'garrison' });

function field({ layers = 39, version = raw.config.version.id, ...opts } = {}) {
  const data = { ...raw, config: { ...raw.config, version: { id: version } }, chess: { member, ally } };
  setGameData(data);
  const units = [[10, 5], [10, 4], [11, 4], [10, 3], [11, 7]].map(([row, col], i) =>
    ({ uid: i + 1, chessId: i === 0 || i === 3 ? 'member' : 'ally', row, col, dir: 'UP' }));
  const h = makeBattle({ data, units, modeId: 'mode_multi_abyss', round: 13, autoFinish: false,
    bonds: { skillfulShip: { count: 2, active: true, layers } }, ...opts });
  h.b.start();
  assert.equal(h.b.errorCount, 0);
  return { ...h, speeds: () => units.map(p => h.unit(p.uid).s.aspd) };
}

test('center and cross get one grant even with two sources, diagonals wait for forty layers', () => {
  const { b, speeds, unit, step, invariants } = field();
  assert.deepEqual(speeds(), [149, 149, 100, 149, 100]);
  assert.equal(unit(2).buffs.filter(x => x.key === 'bond:skillfulShip').length, 1);
  gain(b);
  step(9);
  assert.deepEqual(speeds(), [150, 150, 150, 150, 100]);
  invariants();
});

for (const at of [8, 9, 10]) test('personal pulse samples changes after update ' + at, () => {
  const { b, unit, step } = field();
  const u = unit(2);
  b.retreat(u);
  assert.ok(b.redeploy(u, { free: true }));
  assert.equal(u.s.aspd, 100);
  for (let t = 1; t <= 18; t++) {
    step();
    if (t === at) gain(b);
    assert.equal(u.s.aspd, t < 9 ? 100 : at >= 9 && t < 18 ? 149 : 150, 'update ' + t);
  }
});

test('diagonal qualification persists until the threshold, a new deployment starts a new wait', () => {
  const { b, unit, step } = field();
  const u = unit(3);
  for (let i = 0; i < 2; i++) {
    b.retreat(u);
    assert.ok(b.redeploy(u, { free: true }));
    step(8);
    if (!i) gain(b);
    assert.equal(u.s.aspd, 100);
  }
  step();
  assert.equal(u.s.aspd, 150);
});

test('other rulesets keep immediate coverage', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_multi_normal' }]) {
    const { b, unit } = field(opts);
    const u = unit(2);
    b.retreat(u);
    assert.ok(b.redeploy(u, { free: true }));
    assert.equal(u.s.aspd, 149);
    assert.equal(u._bondPolls, undefined);
  }
});

test('a member leaving the field releases its covered neighbor, with no delayed regrant', () => {
  const { b, unit, step } = field();
  b.retreat(unit(1));
  assert.equal(unit(2).s.aspd, 149);
  b.retreat(unit(4));
  assert.equal(unit(2).s.aspd, 100);
  step(10);
  assert.equal(unit(2).s.aspd, 100);
});

test('non-operator deployments do not enter the holder lookup', () => {
  const { b, speeds } = field();
  b.emit('deploy', { unit: { kind: 'token', ownerId: 'p1' } });
  assert.equal(b.errorCount, 0);
  assert.deepEqual(speeds(), [149, 149, 100, 149, 100]);
});
