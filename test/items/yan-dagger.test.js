import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function lane(grade, round = 8) {
  const op = chessRec({ id: 'op', stats: { atk: 500 } });
  const raw = { ...getVersionData('act3autochess@V3_1_1'), chess: { op } };
  setGameData(raw);
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round, autoFinish: false,
    units: [{ uid: 1, chessId: 'op', row: 10, col: 5, items: ['chess_item_3_03_e_' + grade] },
      { uid: 2, chessId: 'op', row: 10, col: 6 }] });
  const { b } = h;
  b.start();
  h.step(5);
  let rolls = 0;
  b.rng = Object.assign(() => { rolls++; return 0.999; }, b.rng);
  return { h, use(uid) { b.emit('skillStart', { unit: h.unit(uid) }); assert.equal(b.errorCount, 0); return rolls; } };
}

test('ordinary dagger rolls per owner start, including starts at the stack cap', () => {
  const { h, use } = lane('a');
  for (let i = 1; i <= 11; i++) {
    assert.equal(use(2), i - 1);
    assert.equal(use(1), i);
    assert.equal(h.unit(1).s.atk, 500 * (1 + Math.min(i, 10) * 0.05));
  }
});

test('unverified grades and boss rounds keep the guaranteed shortcut', () => {
  for (const { use } of [lane('b'), lane('a', 14)]) assert.equal(use(1), 0);
});
