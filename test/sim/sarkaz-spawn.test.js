import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(resetData);
const thrower = 'enemy_1361_dthrow', punisher = 'enemy_1362_dfat';
const touch = 'enemy_1220_dzoms', gift = 'enemy_1221_dzomg';
function field({ version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const h = makeBattle({
    data: new DataSource(getVersionData(version)), content: 'generic', extraContent: [enemies],
    modeId: 'mode_multi_abyss', round: 7, autoFinish: true, ...opts,
  });
  const { b } = h;
  b.start();
  const draws = [0.75, 0.125, 0.25, 0.875];
  b.rng = Object.assign(() => draws.shift() ?? 0.5, b.rng);
  const births = [];
  b.on('enemySpawn', ({ enemy: e }) => {
    if (e.defId.startsWith(touch) || e.defId.startsWith(gift)) births.push([b.tickCount, e.defId, e.x, e.y]);
  });
  const host = (key, pos = [10.4, 6.625]) => h.spawn(key, {
    pos, route: { start: [10, 9], checkpoints: [[10, 8], [11, 4]], end: [9, 2] },
    sourcePlayerId: 'source', mods: { bountyCoins: 20 },
  });
  return { ...h, host, births, draws };
}

test('both grades use the nearest WALK tile before applying the small offset on resume', () => {
  for (const suffix of ['', '_2']) for (const [key, child, passes] of [[punisher, gift, 1], [thrower, touch, 30]]) {
    const { b, host, step, draws, births, invariants } = field();
    const e = host(key + suffix);
    e.route.legIdx = 1;
    b.applyStatus(e, 'silence', { duration: 2, force: true });
    b.kill(e);
    e.x = 3;
    e.route.legs.length = 0;
    step(passes - 1);
    assert.equal(b.finished, false);
    assert.equal(draws.length, 4);
    assert.deepEqual(births, []);
    step();
    assert.deepEqual(births, [[passes - 1, child + suffix, Math.fround(7.05), Math.fround(9.925)]]);
    const [u] = b.aliveEnemies();
    assert.deepEqual(u.route.legs.map(l => [l.r, l.c]), [[11, 4], [9, 2]]);
    assert.equal(u.sourcePlayerId, 'source');
    assert.equal(u.inTotal, false);
    assert.equal(u.mods.bountyCoins, undefined);
    assert.equal(draws.length, 2);
    b.kill(u);
    step();
    assert.equal(b.finished, true);
    assert.equal(b.errorCount, 0);
    invariants();
  }
});

test('a tied nearest tile follows row then column order, and unreachable offsets never reroll', () => {
  const { b, host, step, draws, births, invariants } = field();
  const a = host(punisher, [10.5, 5.5]), c = host(punisher, [11.1, 7.1]);
  b.grid.setObstacle(11, 7, true);
  b.kill(a);
  b.kill(c);
  assert.equal(draws.length, 4);
  step();
  assert.deepEqual(births, [[0, gift, Math.fround(5.05), Math.fround(9.925)], [0, gift, 7, 11]]);
  assert.equal(draws.length, 0);
  assert.equal(b.errorCount, 0);
  invariants();
});

test('no summoned unit or draws on leak, fall, or timeout while waiting', () => {
  const { b, host, step, draws, births } = field({ timeLimit: 0.1 });
  const a = host(punisher), c = host(thrower), d = host(thrower);
  b.leak(a);
  b._remove(c, 'falldown');
  b.kill(d);
  step(40);
  assert.equal(b.result().reason, 'timeout');
  assert.deepEqual(births, []);
  assert.equal(draws.length, 4);
  assert.equal(b.errorCount, 0);
});

test('other versions, board types and boss rounds retain the immediate replacement at the death point', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { kind: 'unite' }, { modeId: 'mode_multi_normal' }]) {
    const { b, host, births, draws } = field(opts);
    b.kill(host(punisher));
    assert.deepEqual(births, [[0, gift, 6.625, 10.4]]);
    assert.equal(draws.length, 4);
  }
});

test('a wall at the death point is skipped before waiting and the child moves only on the next step', () => {
  const { b, host, step, births, invariants } = field({ flat: { rows: { 10: '##hrrrr#rrfrrrrrrrf##' } } });
  assert.equal(b.grid.walkable(10, 7, true), false);
  b.kill(host(punisher, [10.1, 6.75]));
  step();
  const [u] = b.aliveEnemies();
  assert.deepEqual(births, [[0, gift, Math.fround(6.05), Math.fround(9.925)]]);
  assert.deepEqual([u.x, u.y], [u.spawnX, u.spawnY]);
  step();
  assert.notDeepEqual([u.x, u.y], [u.spawnX, u.spawnY]);
  assert.equal(b.errorCount, 0);
  invariants();
});
