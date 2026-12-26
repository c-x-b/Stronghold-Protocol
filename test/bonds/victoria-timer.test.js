import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { close, readers } from '../helpers/bondReaders.js';

after(() => { setGameData(null); resetData(); });
const field = opts => readers('victoriaShip', { count: 3, items: ['item_a'], ...opts });

test('Victoria snapshots outgoing damage for equipped members on personal checks', () => {
  const { b, a, v, renew, add, step, spawn } = field();
  const target = spawn('enemy_1046_agent', { pos: [10, 8], mods: { hpMul: 100, defMul: 0 } });
  const hit = source => b.dealDamage({ source, target, type: 'phys', amount: 1000 });
  close(hit(v), 1000);
  close(hit(a), 1250);
  renew(a);
  close(hit(a), 1000);
  step(8);
  assert.ok(b.moveRedeploy(a, 11, 4));
  add(10);
  close(hit(a), 1250);
  step();
  close(hit(a), 1330);
  close(hit(v), 1000);
  assert.equal(b.errorCount, 0);
});

test('six-member equipment ATK is independent of the layer timer and bare members get neither', () => {
  const { a, v, renew, add, step } = field({ count: 6, items: ['item_a', 'item_b'] });
  close(a.s.atk, 2200);
  close(v.s.atk, 1000);
  renew(a);
  close(a.s.atk, 2200);
  close(a.s.dmgDealtMul, 1);
  add(10);
  step();
  close(a.s.atk, 2200);
  close(a.s.dmgDealtMul, 1.33);
  const bare = field({ count: 6, items: [] });
  close(bare.a.s.atk, 1000);
  close(bare.a.s.dmgDealtMul, 1);
});

test('other boards retain immediate persistent Victoria damage', () => {
  for (const opts of [{ round: 14 }, { version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }]) {
    const { a, renew } = field(opts);
    renew(a);
    assert.ok(a.findBuff('bond:victoria')?.persist);
  }
});

test('the alternate effect reads once per holder independently of six-member lending', () => {
  const overrides = { bondeffect_victoria: 'bondeffect_victoria_2' };
  for (const count of [3, 6]) {
    const { b, a, v, add, step, renew } = field({ count, overrides });
    close(a.s.atk, 1000);
    close(a.s.dmgDealtMul, 1.25);
    close(v.s.dmgDealtMul, 1);
    renew(a);
    assert.equal(a._bondPolls.entries.length, 1);
    step(8);
    add(10);
    close(a.s.dmgDealtMul, 1.25);
    step();
    close(a.s.dmgDealtMul, 1.33);
    close(a.s.atk, 1000);
    assert.equal(b.errorCount, 0);
  }
});
