import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { close, readers } from '../helpers/bondReaders.js';

after(() => { setGameData(null); resetData(); });
const field = opts => readers('steadShip', opts);

test('Stead adjusts HP proportionally on the member and nonmember’s own updates without a heal', () => {
  const { b, a, v, renew, add, step } = field();
  renew(a);
  step(3);
  renew(v);
  step(5);
  const heals = [];
  b.on('heal', c => heals.push(c));
  for (const u of [a, v]) {
    close(u.s.maxHp, 1250);
    b.dealDamage({ source: null, target: u, type: 'true', amount: 625 });
    close(u.hp, 625);
  }
  add(10);
  step();
  close(a.s.maxHp, 1370);
  close(a.hp, 685);
  close(v.s.maxHp, 1250);
  close(v.hp, 625);
  step(3);
  close(v.s.maxHp, 1370);
  close(v.hp, 685);
  assert.deepEqual(heals, []);
  assert.equal(b.errorCount, 0);
});

test('HP eligibility does not grant retaliation, and moving or releasing a blocker keeps the timer', () => {
  const { b, v, melee, spawn, renew, add, step } = field({ count: 3 });
  const src = spawn('enemy_1046_agent', { pos: [10, 6], mods: { speedMul: 0 } });
  assert.ok(b._checkBlock(src));
  b.releaseBlocked(melee);
  assert.equal(src.blockedBy, null);
  const hp = src.hp;
  b.dealDamage({ source: src, target: melee, type: 'true', amount: 10 });
  close(src.hp, hp);
  renew(v);
  step(8);
  assert.ok(b.moveRedeploy(v, 11, 4));
  add(10);
  close(v.s.maxHp, 1250);
  step();
  close(v.s.maxHp, 1370);
  renew(v);
  close(v.s.maxHp, 1000);
  step();
  close(v.s.maxHp, 1370);
  assert.equal(b.errorCount, 0);
});

test('other fields retain persistent Stead HP', () => {
  for (const opts of [{ round: 14 }, { version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }]) {
    const { v, renew } = field(opts);
    renew(v);
    assert.ok(v.findBuff('bond:steadShip')?.persist);
  }
});

test('Matterhorn and the Ferryman keep their own HP bonuses when Stead refreshes', () => {
  const { a, v, add, step } = field({ players: [{ playerId: 'p1', seat: 0, side: 'L',
    bonds: { steadShip: { active: true, count: 2, tier: 1, layers: 0 } },
    units: [{ uid: 1, chessId: 'chess_char_1_06_a', row: 10, col: 4 },
      { uid: 2, chessId: 'chess_char_1_10_b', row: 10, col: 5 }] }] });
  const hp = [a.s.maxHp, v.s.maxHp];
  add(10);
  step(9);
  close(a.s.maxHp, hp[0] + a.base.maxHp * 0.12);
  close(v.s.maxHp, hp[1] + v.base.maxHp * 0.12);
});
