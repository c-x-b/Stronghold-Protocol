import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

const guard = 'enemy_1329_cbshld_2';
function field({ key = guard, version = 'act3autochess@V3_1_1', custom, ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 12, autoFinish: false,
    units: [{ uid: 1, row: 10, col: 4, dir: 'RIGHT', chessId: 'chess_char_5_16_a', skillIndex: 2 }], ...opts });
  h.b.start();
  const e = h.spawn(key, { pos: [10, 5], mods: { speedMul: 0 }, ...(custom ? { def: { ...data.enemies[key] } } : {}) });
  const count = () => e.findBuff('ab:defDecay')?.stacks ?? 0;
  return { ...h, e, u: h.unit(1), count };
}

test('defense decay counts every injury, excludes HP loss between hits, and caps at 85', () => {
  const { e, u, b, count } = field();
  const hit = { source: u, target: e, type: 'true', amount: 1 };
  b.dealHPLose(hit);
  assert.equal(count(), 0);
  b.dealDamage({ ...hit, type: 'phys' });
  b.loseHp(e, 100, { source: u });
  b.dealDamage({ ...hit, type: 'arts' });
  assert.equal(count(), 2);
  assert.deepEqual([e.findBuff('ab:defDecay').mods.defFlat, e.findBuff('ab:defDecay').mods.resFlat], [-50, -2]);
  for (let i = 3; i <= 86; i++) {
    b.dealDamage(hit);
    assert.equal(count(), Math.min(i, 85));
  }
  assert.equal(b.errorCount, 0);
});

test('damage to an Etlchi S3 candle drains the mirror guard without stripping defense', () => {
  const { u, e, b, count, runUntil } = field();
  assert.ok(u.skill.activate('test', { free: true }));
  assert.ok(runUntil(() => u.mem.candles?.length > 0, 2));
  const candle = u.mem.candles.find(c => c.mem.candleOf === e);
  assert.ok(candle);
  const hp = e.hp;
  b.dealDamage({ source: u, target: candle, type: 'true', amount: 100 });
  assert.equal(e.hp, hp - 100);
  assert.equal(count(), 0);
  b.dealDamage({ source: u, target: e, type: 'true', amount: 100 });
  assert.equal(count(), 1);
  assert.equal(b.errorCount, 0);
});

test('other modes, variants and custom records keep their original HP loss handling', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { modeId: 'mode_single_18' }, { round: 14 },
    { key: 'enemy_1329_cbshld' }, { custom: true }]) {
    const { e, b, count } = field(opts);
    b.loseHp(e, 10);
    assert.equal(count(), 1);
    assert.equal(b.errorCount, 0);
  }
});
