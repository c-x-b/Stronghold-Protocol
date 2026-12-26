import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(resetData);

test('normal mode starts after object updates at tick 14 even with no wave', () => {
  const raw = getVersionData('act3autochess@V3_1_1');
  for (const round of [1, 13, 14]) {
    const actor = chessRec({ id: 'actor', skill: null });
    const { b, step, unit } = makeBattle({
      data: { ...raw, chess: { actor } }, content: 'generic',
      units: [{ uid: 1, chessId: 'actor', row: 10, col: 5 }],
      modeId: 'mode_multi_abyss', round, autoFinish: false,
    });
    const events = [];
    b.on('battleStart', () => events.push('start'));
    b.on('normalModeStart', () => events.push(b.tickCount));
    b.start();
    b.addBuff(unit(1), { key: 'observe', onTick() { if (b.tickCount === 14) events.push('object'); } });
    step(14);
    assert.deepEqual(events, ['start']);
    step(20);
    assert.deepEqual(events, round === 14 ? ['start', 'object'] : ['start', 'object', 14]);
    assert.equal(b.errorCount, 0);
  }
});
