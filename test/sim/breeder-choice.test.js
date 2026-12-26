import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(resetData);
const breeder = 'enemy_1437_dsfull_2';
const second = 'enemy_1436_dsdivi_2', third = 'enemy_1433_dsbasi_2';

function field({ key = breeder, version = 'act3autochess@V3_1_1', custom, ...opts } = {}) {
  const data = getVersionData(version);
  const h = makeBattle({ data, content: 'generic', extraContent: [enemies], modeId: 'mode_multi_abyss',
    round: 11, autoFinish: false, ...opts });
  const { b } = h;
  b.start();
  const spawn = (x = 7) => h.spawn(key, { pos: [10, x], ...(custom ? { def: { ...data.enemies[key] } } : {}) });
  const rolls = [];
  let count = 0;
  b.rng = Object.assign(() => { count++; return rolls.shift() ?? 0.99; }, b.rng);
  return { ...h, rolls, spawn, count: () => count };
}

test('each breeder chooses one child on entry, including a parent that leaks', () => {
  const { b, spawn, rolls, count } = field();
  rolls.push(0.7, 0, 0.6999, 0.7);
  const leak = spawn(), a = spawn(5), other = spawn(6);
  assert.equal(count(), 3);
  b.leak(leak);
  b.kill(other);
  b.kill(a);
  assert.equal(count(), 3);
  const fresh = spawn(7);
  b.kill(fresh);
  assert.equal(count(), 4);
  const kids = b.aliveEnemies();
  assert.deepEqual(kids.map(e => [e.defId, e.x]), [[second, 6], [second, 5], [third, 7]]);
  for (const e of kids) {
    assert.equal(e.inTotal, false);
    assert.equal(e.s.moveSpeed, e.base.moveSpeed * 2);
  }
  assert.equal(b.errorCount, 0);
});

test('reverse deaths use the individual stored choices without a draw or a microbe', () => {
  const { b, spawn, rolls, count } = field();
  rolls.push(0.69999, 0.7);
  const a = spawn(), next = spawn();
  assert.equal(count(), 2);
  b.kill(next);
  assert.equal(b.aliveEnemies().at(-1).defId, third);
  b.kill(a);
  assert.equal(b.aliveEnemies().at(-1).defId, second);
  assert.equal(count(), 2);
  assert.equal(b.errorCount, 0);
});

test('the ordinary breeder keeps its half-probability death roll and non-target records stay unchanged', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { modeId: 'mode_single_18' }, { round: 14 },
    { custom: true }, { key: 'enemy_1437_dsfull' }]) {
    const { b, spawn, rolls, count } = field(opts);
    const a = spawn(), next = spawn();
    assert.equal(count(), 0);
    rolls.push(0.49999, 0.5);
    b.kill(a);
    b.kill(next);
    assert.equal(count(), 2);
    if (opts.key) assert.deepEqual(b.aliveEnemies().map(e => e.defId), ['enemy_1436_dsdivi', 'enemy_1433_dsbasi']);
    assert.equal(b.errorCount, 0);
  }
});
