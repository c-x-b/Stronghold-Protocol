import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

after(resetData);
const { config, enemies } = getVersionData('act3autochess@V3_1_1');
const guard = chessRec({ id: 'guard', skill: null, stats: { maxHp: 100000, atk: 0, blockCnt: 1 } });
const data = new DataSource({ config, chess: { guard }, enemies });
const key = 'enemy_1387_winshd';
function arena(opts = {}) {
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 8, content: 'full', autoFinish: false,
    units: [{ uid: 1, chessId: 'guard', row: 9, col: 6 }], ...opts });
  h.b.start();
  return h;
}
function shield(e, n) {
  assert.deepEqual([e.s.def, e.s.res], [1200 + 120 * n, 20 + 5 * n]);
}

test('default ColdShield waits a full period and stacks past both visual thresholds to ten', () => {
  const h = arena();
  const e = h.spawn(key, { pos: [9, 1], mods: { speedMul: 0 } });
  h.step(89);
  shield(e, 0);
  h.step();
  shield(e, 1);
  h.step(360);
  shield(e, 4); // Q32 carry moves the fifth period to update 451.
  h.step();
  shield(e, 5);
  h.step(450);
  shield(e, 10);
  h.step(90);
  shield(e, 10);
});

test('each shield keeps its phase across block and retreat and stops on removal', () => {
  const h = arena();
  const e = h.spawn(key, { pos: [9, 6] });
  h.step(40);
  assert.equal(e.blockedBy, h.unit(1));
  h.b.retreat(h.unit(1));
  const other = h.spawn(key, { pos: [9, 3] });
  h.step(50);
  assert.ok(!e.blockedBy);
  shield(e, 1);
  shield(other, 0);
  h.b.kill(e);
  h.step(40);
  shield(other, 1);
  h.b.leak(other);
  const fresh = h.spawn(key, { pos: [9, 4] });
  h.step(89);
  shield(fresh, 0);
  shield(other, 1);
  shield(e, 1);
});

test('boss rounds and substituted records retain the old behavior', () => {
  for (const opt of [{ round: 14 }, { data: new DataSource({ config, chess: { guard }, enemies: { alias: { ...enemies[key], effectRef: key } } }) }]) {
    const h = arena(opt);
    const e = h.spawn(opt.data ? 'alias' : key, { pos: [9, 4] });
    h.step(91);
    assert.ok(!e.findBuff('reg:coldShield'));
  }
});
