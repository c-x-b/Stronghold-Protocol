import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { itemGrants } from '../../server/sim/content/items/battle.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });
const hammer = 'chess_item_2_03_e_a';
function field({ count = 6, equipped = true } = {}) {
  const data = getVersionData('act3autochess@V3_1_1');
  setGameData(data);
  const units = [
    { uid: 1, chessId: 'chess_char_4_14_b', skillIndex: 1, items: equipped ? [hammer] : [], row: 10, col: 4, dir: 'RIGHT' },
    { uid: 2, chessId: 'chess_char_1_05_a', row: 11, col: 3 },
    { uid: 3, chessId: 'chess_char_1_05_a', row: 11, col: 2 },
  ];
  const h = makeBattle({ data: new DataSource(data), modeId: 'mode_multi_abyss', round: 6, autoFinish: false, flags: { startOpCooldown: undefined },
    players: [{ playerId: 'p1', seat: 0, side: 'L', colOffset: 0, units,
      bonds: { victoriaShip: { count, active: true, tier: count >= 6 ? 2 : 1, layers: 213 } },
      bondEffectOverrides: { bondeffect_victoria: 'bondeffect_victoria_2' } }],
  });
  const { b } = h;
  b.start();
  assert.equal(b.flags.startOpCooldown, 3);
  assert.equal(b._manualStartDelay, 0);
  const giver = h.unit(1), near = h.unit(2), far = h.unit(3), starts = [];
  assert.equal(giver.skill.id, 'skchr_jesca2_2');
  giver.skill.gainSp(35, 'test');
  b.on('skillStart', ({ unit }) => { if (unit === giver) starts.push(b.tickCount); });
  h.spawn('enemy_1046_agent', { pos: [10, 6], mods: { speedMul: 0, hpMul: 100 } });
  const lent = u => itemGrants(b, u).filter(g => g.id === hammer && g.lent).length;
  return { ...h, giver, near, far, starts, lent };
}

test('Victoria lends the hammer once to neighbours at Jessica S2 start, after the cast lead', () => {
  for (const opts of [{}, { count: 5 }, { equipped: false }]) {
    const { b, giver, near, far, starts, step, lent, invariants } = field(opts);
    const enabled = opts.count !== 5 && opts.equipped !== false;
    step(21);
    const before = near.s.atk, outside = far.s.atk;
    assert.ok(giver.skill.ready);
    assert.ok(giver.skill.activate('test'));
    step();
    assert.equal(giver.skill.spTotal, 0);
    step(5);
    assert.deepEqual(starts, []);
    assert.equal(lent(near), 0);
    assert.equal(near.s.atk, before);
    step();
    assert.deepEqual(starts, [27]);
    assert.equal(lent(near), enabled ? 1 : 0);
    assert.ok(Math.abs(near.s.atk - before - (enabled ? near.base.atk * 0.2 : 0)) < 1e-6);
    assert.equal(lent(far), 0);
    assert.equal(far.s.atk, outside);
    step();
    assert.equal(lent(near), enabled ? 1 : 0);
    assert.equal(b.errorCount, 0);
    invariants();
  }
});

test('leaving during the S2 lead prevents an early or stale Victoria loan', () => {
  for (const elapsed of [22, 27]) {
    const { b, giver, near, starts, step, lent, invariants } = field();
    step(21);
    assert.ok(giver.skill.activate('test'));
    step(elapsed - 21);
    assert.ok(giver.skill.cast);
    b.retreat(giver);
    step(8);
    assert.deepEqual(starts, []);
    assert.equal(lent(near), 0);
    assert.equal(b.errorCount, 0);
    invariants();
  }
});

test('the alternate Victoria loan expires without restarting the lender’s layer timer', () => {
  const { b, giver, near, step, lent } = field();
  step(21);
  assert.ok(giver.skill.activate('test'));
  step(7);
  const grant = itemGrants(b, near).find(g => g.id === hammer && g.lent);
  assert.ok(Math.abs(grant.until - (27 / 30 + 30 + 0.1 * 213)) < 1e-6);
  const holder = giver._bondPolls;
  const count = holder.entries.length;
  const buff = giver.findBuff('bond:victoria');
  giver.atkCd = 999;
  for (const e of b.enemies) b.kill(e);
  step(1540);
  assert.equal(lent(near), 0);
  assert.equal(giver._bondPolls, holder);
  assert.equal(holder.entries.length, count);
  assert.equal(giver.findBuff('bond:victoria'), buff);
  assert.equal(b.errorCount, 0);
});
