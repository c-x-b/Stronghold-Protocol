import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

after(resetData);
const { config, enemies } = getVersionData('act3autochess@V3_1_1');
const guard = chessRec({ id: 'guard', skill: null, stats: { maxHp: 100000, atk: 0, blockCnt: 1 } });
const data = new DataSource({ config, chess: { guard }, enemies });
function lane(key, { pos = [9, 2], tiles = [[9, 6]], route, ...opts } = {}) {
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 4, content: 'full', autoFinish: false,
    units: tiles.map(([row, col], i) => ({ uid: i + 1, chessId: 'guard', row, col })),
    enemies: [{ key, pos, route, mods: { speedMul: 0 } }], ...opts });
  h.b.start();
  h.step(2);
  return { h, b: h.b, e: h.enemy(), u: h.unit(1) };
}

const scout = 'enemy_1402_tgshd_2';
test('Expose accepts physical, arts and true injuries but not HP loss or an absent attacker', () => {
  for (const type of ['phys', 'arts', 'true']) {
    const { b, u, e } = lane(scout);
    const hit = { source: u, target: e, amount: 500, type };
    b.dealHPLose(hit);
    b.dealDamage({ ...hit, source: null });
    assert.ok(!u.findBuff('ab:exposed'));
    b.dealDamage(hit);
    b.dealDamage(hit);
    assert.equal(u.s.dmgTakenMul, 1.2);
    b.retreat(u);
    assert.ok(b.redeploy(u, { tile: [9, 6] }));
    assert.ok(!u.findBuff('ab:exposed'));
    b.applyStatus(e, 'silence', { duration: 2 });
    b.dealDamage(hit);
    assert.ok(!u.findBuff('ab:exposed'));
    assert.equal(b.errorCount, 0);
  }
});

test('other modes retain the scout damaged hook', () => {
  const { b, u, e } = lane(scout, { round: 14 });
  b.dealHPLose({ source: u, target: e, amount: 10 });
  assert.ok(u.findBuff('ab:exposed'));
});
