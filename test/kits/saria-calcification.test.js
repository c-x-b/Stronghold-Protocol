import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ pair = false, grade = 'a', potential = 1, ...opts } = {}) {
  const raw = getVersionData('act3autochess@V3_1_1');
  setGameData(raw);
  const units = (pair ? [1, 2] : [1]).map(uid => ({ uid, row: 10, col: uid + 2, skillIndex: 2,
    chessId: 'chess_char_5_17_' + grade, dir: 'RIGHT', potential }));
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, units, timeLimit: 150, autoFinish: false, ...opts });
  h.b.start();
  return { ...h, u: h.unit(1), a: h.unit(2) };
}

const key = 'saria:calcify';
const enemy = (h, x) => h.spawn('enemy_1251_lysyta', { pos: [10, x], mods: { speedMul: 0, hpMul: 100 } });
const cast = u => assert.ok(u.skill.activate('test', { free: true }));

test('Calcification covers ground and air while inside, slows both and increases only arts damage', () => {
  for (const grade of ['a', 'b']) {
    const h = field({ grade });
    const { u, b, step } = h;
    const e = enemy(h, 5);
    const hit = type => b.dealDamage({ source: null, target: e, amount: 100, type });
    const ordinary = hit('arts');
    const mul = grade === 'a' ? 1.3 : 1.4;
    cast(u);
    assert.equal(e.findBuff(key).mods.moveMul, 0.4);
    assert.equal(hit('arts'), ordinary * mul);
    assert.equal(hit('true'), 100);
    const late = enemy(h, 5);
    assert.ok(late.findBuff(key));
    late.motion = 'FLY';
    late.x = e.x = 8;
    step();
    assert.ok(!late.findBuff(key) && !e.findBuff(key));
    assert.equal(hit('arts'), ordinary);
    late.x = e.x = 5;
    step();
    assert.equal(late.findBuff(key).mods.moveMul, 0.4);
    assert.equal(hit('arts'), ordinary * mul);
    u.skill.end('interrupt');
    assert.ok(!late.findBuff(key) && !e.findBuff(key));
    assert.equal(b.errorCount, 0);
  }
});

test('two active Calcifications do not multiply, and a death removes only that source', () => {
  const h = field({ pair: true });
  const { u, a, b } = h;
  const e = enemy(h, 5);
  cast(u);
  cast(a);
  assert.equal(e.s.artsTakenMul, 1.3);
  b.kill(a);
  assert.equal(e.findBuff(key).source, u);
  assert.equal(e.s.artsTakenMul, 1.3);
  assert.ok(b.relocate(u, 10, 1));
  assert.ok(!e.findBuff(key));
  assert.ok(b.relocate(u, 10, 3));
  assert.ok(e.findBuff(key));
  b.kill(u);
  assert.equal(e.s.artsTakenMul, 1);
  assert.equal(b.errorCount, 0);
});

test('other modes keep the Calcification pulse and its timed tail', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_single_18' }]) {
    const h = field(opts);
    const e = enemy(h, 5);
    cast(h.u);
    assert.ok(!e.findBuff(key));
    h.step();
    h.u.skill.end('interrupt');
    assert.ok(e.findBuff(key));
    h.step(16);
    assert.ok(!e.findBuff(key));
  }
});
