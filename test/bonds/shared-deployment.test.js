import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { installLayerReaders, watchBond } from '../../server/sim/content/bonds/periodic.js';
import { trackTileAura } from '../../server/sim/content/kits/shared/tileAura.js';
import { readers } from '../helpers/bondReaders.js';

after(() => { setGameData(null); resetData(); });

test('a renewal inside a bond poll invalidates the rest of the old deployment immediately', () => {
  const { b, a, renew, step } = readers('preciShip');
  let reads = 0;
  installLayerReaders(b, [a], () => ++reads, 'test:layers', () => ({}));
  watchBond(b, a, 0.3, () => renew(a));
  watchBond(b, a, 0.3, () => { reads += 100; });
  step(1);
  assert.equal(reads, 0);
  step(1);
  assert.equal(reads, 1);
  b.retreat(a);
  step(10);
  assert.equal(reads, 1);
  assert.ok(b.redeploy(a, { free: true }));
  step(1);
  assert.equal(reads, 2);
  assert.equal(b.errorCount, 0);
});

test('tile coverage hands off on the same frame and follows each new deployment', () => {
  const { b, a, v, melee, renew, step } = readers('preciShip');
  const key = 'test:tile';
  for (const [source, value] of [[a, 2], [melee, 1]]) {
    trackTileAura(b, source, key, value, () => v.deployed ? [v] : [], { atk: value });
  }
  step(1);
  const owner = () => v.findBuff(key)?.source;
  assert.equal(owner(), a);
  b.retreat(a);
  assert.equal(owner(), melee);
  assert.ok(b.redeploy(a, { free: true }));
  assert.equal(owner(), a);
  renew(v);
  assert.equal(owner(), a);
  b.retreat(melee);
  b.retreat(a);
  assert.equal(owner(), undefined);
  assert.equal(b.errorCount, 0);
});
