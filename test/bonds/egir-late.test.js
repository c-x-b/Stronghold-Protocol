import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { bondLayers, setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });
function chain({ reverse = false, round = 11, hp = 20000, count = 3, extra = 0 } = {}) {
  const raw = getVersionData('act3autochess@V3_1_1');
  const rec = id => chessRec({ id, skill: null, stats: { maxHp: hp, def: 0 }, bonds: id === 'member' ? ['egirShip'] : [] });
  const data = { ...raw, chess: { member: rec('member'), other: rec('other') } };
  setGameData(data);
  const units = [1, 2, 3, 4].map(uid => ({ uid, chessId: uid < 4 ? 'member' : 'other', row: 10, col: 2 + uid, dir: 'RIGHT' }));
  for (let i = 0; i < extra; i++) units.push({ uid: 5 + i, chessId: 'other', row: 8, col: 7 + i });
  if (reverse) units.reverse();
  const h = makeBattle({ data, units, modeId: 'mode_multi_abyss', round, autoFinish: false,
    bonds: { egirShip: { count, active: true, layers: 0 } } });
  const { b } = h;
  const hits = [];
  b.on('damaged', ({ target, credit, dmg }) => {
    if (dmg.tags.includes('bond:egir:devour')) hits.push([target.uid, credit.uid, b.tickCount]);
  });
  b.start();
  return { ...h, hits };
}

test('Aegir groups marks by victim in registration order on the first object pass after mode change', () => {
  for (const reverse of [true, false]) {
    const { b, hits, step } = chain({ reverse });
    assert.deepEqual(hits, []);
    step(15);
    assert.deepEqual(hits, []);
    step();
    assert.deepEqual(hits, [[2, 1], [3, 1], [3, 2], [4, 1], [4, 2], [4, 3]].map(pair => [...pair, 15]));
    step(15);
    assert.equal(hits.length, 6);
    assert.equal(b.errorCount, 0);
  }
});

test('marks survive movement and departure of the marker but never follow a replacement victim', () => {
  const { b, unit, step, hits } = chain();
  step(15);
  b.retreat(unit(2));
  assert.ok(b.redeploy(unit(2)));
  assert.ok(b.moveRedeploy(unit(3), 11, 5));
  step();
  assert.deepEqual(hits.map(x => x.slice(0, 2)), [[3, 1], [3, 2], [4, 1], [4, 2], [4, 3]]);
  assert.equal(b.errorCount, 0);
});

test('all lethal marks resolve before the single free revival batch', () => {
  const { b, unit, step, hits } = chain({ count: 6, hp: 1000 });
  const at = [];
  b.on('deploy', ({ unit: u }) => at.push([u.uid, hits.length]));
  step(16);
  assert.deepEqual(hits.map(x => x[0]), [2, 3, 4]);
  assert.deepEqual(at, [[2, 3], [3, 3]]);
  assert.ok(unit(2).alive && unit(3).alive && !unit(4).alive);
  assert.equal(b.errorCount, 0);
});

test('the first valid mark adds layers before damage, once per victim even when the hit is lethal', () => {
  for (const hp of [1000, 20000]) {
    const { b, step } = chain({ hp });
    const atHit = [], atDeath = [];
    const read = () => bondLayers(b, 'p1', 'egirShip');
    b.on('damaged', ({ dmg }) => { if (dmg.tags.includes('bond:egir:devour')) atHit.push(read()); });
    b.on('death', () => atDeath.push(read()));
    step(15);
    assert.equal(read(), 0);
    step();
    assert.deepEqual(atHit, hp === 1000 ? [1, 2, 3] : [1, 2, 2, 3, 3, 3]);
    assert.deepEqual(atDeath, hp === 1000 ? [1, 2, 3] : []);
    assert.equal(read(), 3);
  }
});

test('inheritance waits for each marker’s next personal pulse after the marks, even on a busy board', () => {
  for (const [round, tick] of [[11, 22], [12, 19]]) {
    const { unit, step, b } = chain({ extra: 4, round });
    const stats = u => [u.s.atk, u.s.blockCnt];
    step(tick - 4);
    assert.deepEqual(stats(unit(2)), [500, 2]);
    step();
    assert.deepEqual(stats(unit(2)), [1500, 6]);
    step(3);
    assert.deepEqual(stats(unit(1)), [500, 2]);
    step();
    assert.deepEqual(stats(unit(1)), [2000, 8]);
    assert.ok(b.moveRedeploy(unit(1), 11, 3));
    step(20);
    assert.deepEqual(stats(unit(1)), [2000, 8]);
    assert.deepEqual(stats(unit(2)), [1500, 6]);
    assert.equal(b.errorCount, 0);
  }
});

test('a replacement marker reads its own balance once on the new life’s first update', () => {
  const { b, unit, step } = chain({ extra: 4 });
  step(16);
  const u = unit(1);
  b.retreat(u);
  assert.ok(b.redeploy(u));
  assert.equal(u.s.atk, 500);
  step();
  assert.equal(u.s.atk, 2000);
  step(10);
  assert.equal(u.buffs.filter(bf => bf.key === 'bond:egir:devour').length, 1);
  assert.equal(b.errorCount, 0);
});
