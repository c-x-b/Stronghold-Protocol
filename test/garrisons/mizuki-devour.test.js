import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { bondLayers, setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ version = 'act3autochess@V3_1_1', grade = 'a', layers = 20, ...opts } = {}) {
  const raw = getVersionData(version);
  const ally = chessRec({ id: 'ally', skill: null, stats: { maxHp: 10000 } });
  const data = { ...raw, chess: { ...raw.chess, ally } };
  setGameData(data);
  const units = [
    { uid: 1, chessId: 'ally', row: 10, col: 4 },
    { uid: 2, chessId: 'ally', row: 11, col: 5 },
    { uid: 3, chessId: 'chess_char_4_11_' + grade, row: 10, col: 5, dir: 'RIGHT' },
    { uid: 4, chessId: 'ally', row: 9, col: 2 },
  ];
  const h = makeBattle({
    data, units, modeId: 'mode_multi_abyss', round: 12, autoFinish: false,
    bonds: { egirShip: { active: true, count: 3, layers } }, ...opts,
  });
  h.b.start();
  assert.equal(h.b.errorCount, 0);
  assert.equal(bondLayers(h.b, 'p1', 'egirShip'), layers);
  const slow = u => u.findBuff('gar:garrison_59_' + grade + ':slow')?.mods.moveMul;
  return { ...h, slow };
}

test('Mizuki ignores devour even when its victim, credited marker or both can apply slow', () => {
  for (const grade of ['a', 'b']) for (const [victim, marker] of [[1, 4], [4, 2], [1, 2]]) {
    const { b, unit, slow } = field({ grade });
    const target = unit(victim);
    const hit = { target, source: target, credit: unit(marker), type: 'phys', amount: 5000 };
    b.dealHPLose({ ...hit, tags: ['bond:egir:devour'] });
    assert.ok(target.hp > 0 && target.hp < target.s.maxHp);
    assert.equal(slow(target), undefined);
    b.dealHPLose({ ...hit, amount: 100 });
    assert.ok(slow(target) < 1);
  }
});

test('Mizuki still slows enemies at the live layer threshold from self and cardinal neighbors only', () => {
  for (const [grade, threshold] of [['a', 20], ['b', 10]]) for (const layers of [threshold - 1, threshold]) {
    const { b, unit, spawn, slow } = field({ grade, layers });
    for (const id of [1, 2, 3, 4]) {
      const target = spawn('enemy_1046_agent', { pos: [10, 8] });
      b.dealDamage({ source: unit(id), target, amount: 1, type: 'true' });
      assert.equal(slow(target), id !== 4 && layers === threshold ? 0.99 : undefined);
    }
  }
});

test('outside regular V3.1.1, devour retains its previous output behavior', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_multi' }, { kind: 'boss' }]) {
    const { b, unit, slow } = field(opts);
    const target = unit(1);
    b.dealHPLose({ source: target, target, credit: unit(2), amount: 5000, type: 'phys', tags: ['bond:egir:devour'] });
    assert.equal(slow(target), 0.99);
  }
});
