import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData, battleStore } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

const raw = getVersionData('act3autochess@V3_1_1');
setGameData(raw);
after(() => { setGameData(null); resetData(); });

function field(grade, round = 11) {
  const h = makeBattle({
    data: new DataSource(raw), modeId: 'mode_multi_abyss', round, autoFinish: false, hooks: [],
    units: [{ uid: 1, row: 10, col: 3, chessId: 'chess_char_1_18_a', items: ['chess_item_2_10_e_' + grade] }],
  });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  const grant = [...battleStore(b, 'items:rt').grants.get(u).values()][0];
  return { ...h, u, grant, restart() {
    b.retreat(u, { reason: 'raid' });
    assert.ok(b.redeploy(u, { free: true, tile: [10, 3], keepSp: true }));
  } };
}

test('own glove counts preparation, preserves phase through moves and caps at twenty', () => {
  for (const [grade, rate] of [['a', 2], ['b', 3]]) {
    const { b, u, step, restart } = field(grade);
    const opening = u.s.aspd;
    restart();
    const base = u.s.aspd;
    assert.equal(opening, base + 3 * rate); // 94 preparation ticks
    step(29);
    assert.equal(u.s.aspd, base);
    step(1);
    assert.equal(u.s.aspd, base + rate);
    step(12);
    assert.ok(b.moveRedeploy(u, 10, 4));
    assert.equal(u.s.aspd, base + rate);
    step(18);
    assert.equal(u.s.aspd, base + 2 * rate);
    step(17 * 30 + 1); // the accumulated Q32 remainder exceeds epsilon by now
    assert.equal(u.s.aspd, base + 19 * rate);
    step(30);
    assert.equal(u.s.aspd, base + 20 * rate);
    step(30);
    assert.equal(u.s.aspd, base + 20 * rate);
    assert.equal(b.errorCount, 0);
  }
});

test('damage breaks the child until rebirth, including a hit on a stack tick', () => {
  const { b, u, step, restart, grant } = field('a');
  restart();
  const base = u.s.aspd;
  step(30);
  b.addBuff(u, { key: 'shield', shieldHits: 1 });
  const hit = () => b.dealDamage(null, u, { amount: 10, type: 'true' });
  hit();
  assert.equal(u.s.aspd, base + 2);
  hit();
  assert.equal(u.s.aspd, base);
  assert.ok(b.moveRedeploy(u, 10, 4));
  step(60);
  assert.equal(u.s.aspd, base);
  restart();
  step(30);
  assert.equal(u.s.aspd, base + 2);
  grant.dispose();
  step(60);
  assert.equal(u.s.aspd, base);
  assert.equal(b.errorCount, 0);
});

test('outside regulation the glove keeps the global clock', () => {
  const { u, step } = field('a', 14);
  const base = u.s.aspd;
  step(31);
  assert.equal(u.s.aspd, base + 2);
});
