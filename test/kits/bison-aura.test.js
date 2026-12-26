import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

const key = 'bison:behind';
function field({ grade = 'a', potential = 1, ally = 'chess_char_3_26_a', pair = false, ...opts } = {}) {
  const raw = getVersionData('act3autochess@V3_1_1');
  setGameData(raw);
  const units = [
    { uid: 1, row: 10, col: 4, dir: 'RIGHT', chessId: 'chess_char_1_14_' + grade, potential },
    { uid: 2, row: 10, col: 3, dir: 'RIGHT', chessId: ally },
  ];
  if (pair) units.push({ uid: 3, row: 10, col: 2, dir: 'LEFT', chessId: 'chess_char_1_14_b', potential: 6 });
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, units, autoFinish: false, ...opts });
  h.b.start();
  return { ...h, u: h.unit(1), a: h.unit(2) };
}

test('Bison gives flat DEF to himself and the Vanguard or Guard behind him at both ranks', () => {
  for (const [grade, potential, flat] of [['a', 1, 25], ['a', 6, 45], ['b', 1, 50], ['b', 6, 70]]) {
    for (const ally of ['chess_char_3_26_a', 'chess_char_1_05_a', 'chess_char_1_08_a']) {
      const { b, u, a } = field({ ally, grade, potential });
      assert.equal(u.findBuff('bison:self').mods.defFlat, flat);
      assert.equal(a.findBuff(key)?.mods.defFlat, a.def.profession === 'CASTER' ? undefined : flat);
      assert.equal(b.errorCount, 0);
    }
  }
});

test('Bison drops the old tile before same-step damage, covers immediate returns and follows turns', () => {
  const { b, u, a, step } = field();
  step(16);
  const covered = a.s.def;
  assert.ok(b.relocate(a, 10, 5));
  assert.equal(a.s.def, covered - 25);
  assert.equal(b.dealDamage({ source: null, target: a, type: 'phys', amount: covered + 100 }), 125);
  assert.ok(b.relocate(a, 10, 3));
  assert.equal(a.s.def, covered);
  b.releaseBlocked(u);
  u.dir = 'LEFT';
  b.refreshRange(u);
  step();
  assert.ok(!a.findBuff(key));
  assert.ok(b.moveRedeploy(a, 10, 5));
  assert.equal(a.s.def, covered);
  b.retreat(u);
  assert.ok(!a.findBuff(key));
  assert.equal(b.errorCount, 0);
});

test('losing the stronger Bison leaves exactly the weaker aura', () => {
  const { b, u, a, unit } = field({ pair: true });
  assert.equal(a.findBuff(key).mods.defFlat, 70);
  b.kill(unit(3));
  assert.equal(a.findBuff(key).source, u);
  assert.equal(a.findBuff(key).mods.defFlat, 25);
  b.kill(u);
  assert.ok(!a.findBuff(key));
  assert.equal(b.errorCount, 0);
});

test('other boards retain the half-second rear aura pulse', () => {
  const { b, u, a, step } = field({ round: 14 });
  step(2);
  b.retreat(u);
  assert.ok(a.findBuff(key));
  step(19);
  assert.ok(!a.findBuff(key));
});
