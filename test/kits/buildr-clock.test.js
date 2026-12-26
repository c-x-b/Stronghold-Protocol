import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field(opts = {}) {
  const raw = getVersionData('act3autochess@V3_1_1');
  setGameData(raw);
  const units = [1, 2].map(uid => ({ uid, row: 10, col: uid + 2, chessId: 'chess_char_3_26_a',
    skillIndex: 1, potential: uid === 1 ? 1 : 5 }));
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, units, autoFinish: false, ...opts });
  h.b.start();
  return { ...h, u: h.unit(1), a: h.unit(2) };
}

const hp = u => u.findBuff('buildr:hp');

test('Buildr counts her own preparation updates and gains HP exactly once on update 901', () => {
  const { u, a, b, step } = field();
  const base = u.s.maxHp;
  assert.deepEqual([u._openingBlock.updates, a._openingBlock.updates], [94, 89]);
  step(900 - 94);
  assert.ok(!hp(u) && !hp(a));
  b.releaseBlocked(u);
  assert.ok(b.moveRedeploy(u, 11, 5));
  step();
  const grant = hp(u);
  assert.equal(grant.mods.hpPct, 0.15);
  assert.equal(u.s.maxHp, base * 1.15);
  step(4);
  assert.ok(!hp(a));
  step();
  assert.equal(hp(a).mods.hpPct, 0.18);
  step(900);
  assert.equal(hp(u), grant);
  assert.equal(b.errorCount, 0);
});

test('a real redeploy discards the pending grant and restarts at zero', () => {
  const { u, a, b, step } = field();
  step(900 - 94);
  b.retreat(u);
  b.retreat(a);
  assert.ok(b.redeploy(u, { free: true }));
  step(900);
  assert.ok(!hp(u) && !hp(a));
  step();
  assert.equal(hp(u).mods.hpPct, 0.15);
  assert.equal(b.errorCount, 0);
});

test('outside regulation Buildr keeps the shared battle-time delay', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_single_18' }]) {
    const { u, a, step } = field(opts);
    step(899);
    assert.ok(!hp(u) && !hp(a));
    step(2);
    assert.ok(hp(u) && hp(a));
  }
});
