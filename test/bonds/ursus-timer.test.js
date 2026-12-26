import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { resetData } from '../../server/data.js';
import { setGameData, bondLayers } from '../../server/sim/content/support/index.js';
import { readers, close } from '../helpers/bondReaders.js';

after(() => { setGameData(null); resetData(); });

function field({ count = 3, layers = 10, ...opts } = {}) {
  const players = [{ playerId: 'p1', seat: 0, side: 'L',
    units: [1, 2].map(uid => ({ uid, chessId: 'member', row: 10, col: 3 + uid })),
    bonds: { ursusShip: { count, active: true, tier: count >= 6 ? 2 : 1, layers } } }];
  const h = readers('ursusShip', { players, ...opts });
  const spawn = (x = 9) => h.spawn('enemy_1046_agent', { pos: [10, x], mods: { speedMul: 0, hpMul: 100 } });
  h.a.atkCd = h.v.atkCd = 999;
  return { ...h, spawn };
}

test('Ursus kills change layers immediately but ATK and HP sample on each member’s clock', () => {
  const { b, a, v, renew, step, spawn } = field();
  close(a.s.atk, 1425);
  close(a.s.maxHp, 1130);
  renew(a);
  close(a.s.atk, 1000);
  step(3);
  renew(v);
  step(5);
  v.hp = v.s.maxHp / 2;
  b.kill(spawn(), a);
  assert.equal(bondLayers(b, 'p1', 'ursusShip'), 12);
  close(a.s.atk, 1425);
  step();
  close(a.s.atk, 1440);
  close(a.s.maxHp, 1136);
  close(a.hp, 1136);
  close(v.s.atk, 1425);
  close(v.hp, 565);
  b.kill(spawn(), a);
  assert.equal(bondLayers(b, 'p1', 'ursusShip'), 14);
  step(3);
  close(a.s.atk, 1440);
  close(v.s.atk, 1455);
  close(v.s.maxHp, 1142);
  close(v.hp, 571);
  assert.equal(b.errorCount, 0);
});

test('a move keeps the personal phase, expiry is reconciled even on unchanged layers, and death ends it', () => {
  const { b, a, renew, step, add } = field();
  renew(a);
  step(8);
  assert.ok(b.moveRedeploy(a, 11, 4));
  b.removeBuff(a, 'bond:ursus');
  step();
  close(a.s.atk, 1425);
  b.kill(a);
  add(2);
  step(10);
  assert.equal(a.findBuff('bond:ursus'), null);
  assert.ok(b.redeploy(a, { free: true }));
  step();
  close(a.s.atk, 1440);
  assert.equal(a.buffs.filter(x => x.key === 'bond:ursus').length, 1);
  assert.equal(b.errorCount, 0);
});

test('other boards retain the shared layer refresh', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_single_18' }]) {
    const { a, v, add, step } = field(opts);
    add(2);
    step(2);
    close(a.s.atk, 1440);
    close(v.s.atk, 1440);
  }
});
