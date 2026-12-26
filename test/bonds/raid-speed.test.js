import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

const raw = getVersionData('act3autochess@V3_1_1');
after(() => { setGameData(null); resetData(); });
const key = 'bond:raidShip:aspd';

function field({ layers = 49, version = raw.config.version.id, ...opts } = {}) {
  const data = { ...raw, config: { ...raw.config, version: { id: version } } };
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 4, autoFinish: false,
    units: [{ uid: 1, chessId: 'chess_char_3_18_a', skillIndex: 1, row: 11, col: 4 },
      { uid: 2, chessId: 'chess_char_2_11_a', row: 10, col: 4 }],
    bonds: { raidShip: { active: true, count: 2, tier: 1, layers } }, ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1), v = h.unit(2);
  const speed = () => [u.s.aspd, v.s.aspd];
  const add = n => b.addLayers('p1', 'raidShip', n);
  return { ...h, u, v, speed, add };
}

test('a Raid member and nonmember read 49 to 50 on their own half-second phases', () => {
  const { b, u, v, step, speed, add, invariants } = field();
  assert.deepEqual([u._openingBlock.updates, v._openingBlock.updates], [73, 68]);
  assert.deepEqual(speed(), [100, 100]);
  assert.equal(add(1), 1);
  step();
  assert.deepEqual(speed(), [100, 100]);
  step();
  assert.deepEqual(speed(), [150, 100]);
  step(4);
  assert.deepEqual(speed(), [150, 100]);
  step();
  assert.deepEqual(speed(), [150, 150]);
  const granted = v.findBuff(key);
  add(6);
  step(30);
  assert.deepEqual(speed(), [150, 150]);
  assert.equal(v.findBuff(key), granted);
  assert.equal(v.buffs.filter(bf => bf.key === key).length, 1);
  assert.equal(b.errorCount, 0);
  invariants();
});

test('the first update on a rebuilt holder reads current layers, while a move retains its phase', () => {
  const { b, u, v, step, speed, add } = field();
  step();
  assert.ok(b.moveRedeploy(v, 10, 3));
  add(1);
  step();
  assert.deepEqual(speed(), [150, 100]);
  b.retreat(u, { reason: 'raid' });
  assert.ok(b.redeploy(u, { free: true, tile: [11, 6], keepSp: true }));
  assert.deepEqual(speed(), [100, 100]);
  step();
  assert.deepEqual(speed(), [150, 100]);
  step(4);
  assert.deepEqual(speed(), [150, 150]);
});

test('a starting milestone is read during preparation, never inherited before an eligible attachment', () => {
  const seen = [];
  const { b, u, step, speed } = field({ layers: 50, setup(b) {
    b.on('deploy', ({ unit, initial }) => {
      seen.push(unit.s.aspd);
      if (initial && unit.uid === 1) b.addBuff(unit, { key: 'hidden', flags: { untargetable: true } });
    }, { priority: 100 });
  } });
  assert.deepEqual(seen, [100, 100]);
  assert.deepEqual(speed(), [100, 150]);
  b.removeBuff(u, 'hidden');
  step(16);
  assert.deepEqual(speed(), [100, 150]);
  b.retreat(u);
  assert.ok(b.redeploy(u, { free: true }));
  assert.equal(u.s.aspd, 100);
  step();
  assert.deepEqual(speed(), [150, 150]);
});

test('other versions and fields retain the existing match-long grant', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_multi_normal' }]) {
    const { u, v } = field({ layers: 50, ...opts });
    assert.ok(u.findBuff(key)?.persist);
    assert.ok(v.findBuff(key)?.persist);
  }
});
