import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { close, readers } from '../helpers/bondReaders.js';

after(() => { setGameData(null); resetData(); });
const field = opts => readers('deputShip', opts);

test('Deput refreshes defense individually for all operators without replacing the card modifier', () => {
  const { b, a, v, renew, step, add } = field();
  renew(a);
  step(3);
  renew(v);
  step(5);
  assert.ok(b.moveRedeploy(a, 11, 4));
  add(10);
  close(a.s.def, 1150);
  step();
  close(a.s.def, 1270);
  close(v.s.def, 1150);
  step(3);
  close(v.s.def, 1270);
  for (const u of [a, v]) {
    close(u.s.redeployMul, 0.7);
    assert.equal(u.buffs.filter(x => x.mods?.redeployMul != null).length, 1);
  }
  assert.equal(b.errorCount, 0);
});

test('the card keeps its discount through death before the first read and later redeployment', () => {
  const { a, b, renew, step, add } = field();
  renew(a);
  close(a.s.def, 1000);
  b.kill(a);
  close(a.respawnAt - b.time, 14);
  add(10);
  step();
  assert.ok(b.redeploy(a, { free: true }));
  close(a.s.def, 1000);
  close(a.s.redeployMul, 0.7);
  step();
  close(a.s.def, 1270);
  b.retreat(a);
  close(a.respawnAt - b.time, 14);
  assert.equal(b.errorCount, 0);
});

test('other rulesets retain persistent defense and the discount on the same card', () => {
  for (const opts of [{ round: 14 }, { version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }]) {
    const { v, renew } = field(opts);
    renew(v);
    close(v.s.def, 1150);
    close(v.s.redeployMul, 0.7);
    assert.ok(v.findBuff('bond:deputShip').mods.defPct > 0);
  }
});
