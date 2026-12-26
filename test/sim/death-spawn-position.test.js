import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { Grid } from '../../server/sim/grid.js';
import { deathSpawnPosition } from '../../server/sim/content/enemies/deathSpawnPosition.js';
import { remainingRoute } from '../../server/sim/content/enemies/helpers.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(resetData);
const rect = { r0: 9, r1: 12, c0: 2, c1: 10 };
const route = { start: [9, 10], end: [9, 2] };
function sample(pos, draws, path = route, grid = new Grid({ rows: Array(13).fill('rrrrrrrrrrr') }, rect)) {
  let n = 0;
  const result = deathSpawnPosition({ grid, rng: () => draws[n++] }, pos, path);
  assert.equal(n, 2);
  return result;
}

test('a single child draws column then row once and keeps the signed fractional death point', () => {
  const pos = Object.freeze([10.125, 7.875]);
  assert.deepEqual(sample(pos, [0.25, 0.875]), [10.5, 7.625]);
  assert.deepEqual(sample(pos, [0.75, 0.125]), [9.75, 8.125]);
  assert.deepEqual(sample(pos, [0, 1 - 1 / 4294967296]), [10.625, 7.375]);
  assert.deepEqual(sample([9.8423451, 4.2], [0.1, 0.501234567]), [9.84358024597168, 3.799999713897705]);
});

test('a blocked coordinate rejects the entire offset, without retries or sliding along the wall', () => {
  const grid = new Grid({ rows: Array(13).fill('rrrrrrrrrrr') }, rect);
  grid.setObstacle(10, 7, true);
  const pos = [10.25, 6.25];
  assert.deepEqual(sample(pos, [0.875, 0.25], route, grid), pos);
  // At exactly 6.5 the even column is 6. At 7.5 it is 8.
  assert.deepEqual(sample(pos, [0.75, 0.25], route, grid), [10, 6.5]);
  assert.deepEqual(sample([10, 8], [0, 0.5], route, grid), [10, 7.5]);
  assert.deepEqual(sample([9.125, 2], [0.75, 0]), [8.625, 2.25]);
  assert.deepEqual(sample([9, 2], [0.75, 0]), [9, 2]);
  assert.deepEqual(sample([9, 2], [0.625, 0.75]), [9.25, 2.125]);
});

test('an open tile needs a path to the final destination, not just the next checkpoint', () => {
  const grid = new Grid({ rows: Array(13).fill('rrrrrr#rrrr') }, rect);
  const path = { ...route, steps: [{ t: 'move', p: [10, 9] }] };
  assert.ok(grid.walkable(10, 8));
  assert.deepEqual(sample([10, 8], [0.625, 0.75], path, grid), [10, 8]);
  assert.deepEqual(sample([10, 4], [0.625, 0.75], path, grid), [10.25, 4.125]);
});

test('offsetting the birth position does not rewind the inherited route or move the next checkpoint', () => {
  const h = makeBattle({
    data: new DataSource(getVersionData('act3autochess@V3_1_1')), stageId: 'act3autochess_m03',
    modeId: 'mode_multi_abyss', round: 5, content: 'generic', autoFinish: false,
  });
  h.b.start();
  const parent = h.spawn('enemy_1195_sfyin', { pos: [10, 6], route: { ...route, checkpoints: [[10, 9], [10, 5]] } });
  parent.route.legIdx = 1;
  const path = remainingRoute(parent);
  const pos = sample(path.start, [0.75, 0.375], path, h.b.grid);
  const child = h.spawn('enemy_1196_msfyin', { pos, route: path });
  assert.deepEqual([child.spawnY, child.spawnX], [9.875, 6.25]);
  assert.deepEqual(path.start, [10, 6]);
  assert.deepEqual(child.route.legs, [{ t: 'move', r: 10, c: 5 }, { t: 'move', r: 9, c: 2, final: true }]);
  assert.equal(h.b.errorCount, 0);
  h.invariants();
});
