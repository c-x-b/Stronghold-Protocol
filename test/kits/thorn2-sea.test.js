import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b);

function field({ version = 'act3autochess@V3_1_1', grade = 'a', ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, autoFinish: false,
    units: [{ uid: 1, chessId: 'chess_char_6_01_' + grade, row: 10, col: 4, skillIndex: 2 }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.atkCd = 999;
  const e = h.spawn('test_foe', { pos: [10, 5], def: enemyRec({ hp: 1e7, atk: 100, def: 100, res: 50, speed: 0 }) });
  assert.ok(u.skill.activate('test', { free: true }));
  assert.ok(h.runUntil(() => u.mem.zones?.length > 0, 2));
  return { ...h, u, e };
}

test('S3 multiplies the final attack and defense including percentage and flat bonuses', () => {
  for (const grade of ['a', 'b']) {
    const { b, e, u, step } = field({ grade });
    const { atk, def, magic_resistance: res } = u.skill.bb;
    step(5);
    close(e.s.atk, 100 * (1 + atk));
    close(e.s.def, 100 * (1 + def));
    b.addBuff(e, { key: 'percent', mods: { atkPct: 0.5, defPct: 0.5 } });
    close(e.s.atk, grade === 'a' ? 132 : 150 * (1 + atk));
    close(e.s.def, grade === 'a' ? 102 : 150 * (1 + def));
    b.addBuff(e, { key: 'flat', mods: { atkFinal: 20, defFlat: 20 } });
    close(e.s.atk, 170 * (1 + atk));
    close(e.s.def, 180 * (1 + def));
    close(e.s.res, 50 * (1 + res));
    assert.equal(b.errorCount, 0);
  }
});

test('only the strongest overlapping zone applies, returning to the younger zone after expiry', () => {
  const { b, e, u, step } = field();
  const weak = u.mem.zones[0];
  const strong = { ...weak, t: 16, dur: 16.25 };
  u.mem.zones.unshift(strong);
  b.addBuff(e, { key: 'percent', mods: { atkPct: 0.5, defPct: 0.5 } });
  step(5);
  assert.equal(e.buffs.filter(x => x.key === 'thorn2:sea').length, 1);
  close(e.s.atk, 150 * 0.79);
  close(e.s.def, 150 * 0.59);
  close(e.s.res, 50 * 0.59);
  assert.equal(u.mem.zones.length, 1);
  step(8);
  close(e.s.atk, 132);
  close(e.s.def, 102);
  assert.equal(b.errorCount, 0);
});

test('other rulesets retain additive ATK and DEF percentages', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_multi_normal' }]) {
    const { b, e, step } = field(opts);
    b.addBuff(e, { key: 'percent', mods: { atkPct: 0.5, defPct: 0.5 } });
    step(5);
    close(e.s.atk, 138);
    close(e.s.def, 118);
    close(e.s.res, 34);
  }
});
