import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

const data = getVersionData('act3autochess@V3_1_1');
after(() => { setGameData(null); resetData(); });

test('stopping Fang S2 withdraws its modifiers before release, even with a new same-key grant', () => {
  for (const tier of ['a', 'b']) for (const replace of [false, true]) {
    setGameData(data);
    const h = makeBattle({
      data: new DataSource(data), modeId: 'mode_multi_abyss', round: 6, autoFinish: false,
      units: [
        { uid: 1, chessId: 'chess_char_3_20_' + tier, row: 10, col: 8 },
        { uid: 2, chessId: 'chess_char_1_02_a', row: 9, col: 2 },
      ],
      enemies: [{ key: 'enemy_1046_agent', count: 2, pos: [10, 8], mods: { speedMul: 0, hpMul: 100 } }],
    });
    const { b, step } = h;
    b.start();
    const fang = h.unit(1), other = h.unit(2);
    const original = fang.findBuff('skill:' + fang.id);
    const stats = () => [fang.s.blockCnt, fang.s.def, fang.blocking.length];
    const released = [];
    let replacement;
    b.on('unblocked', ({ blocker, enemy }) => {
      if (blocker !== fang) return;
      released.push([enemy.id, ...stats()]);
      // Inject an unrelated grant in the synchronous release listener.
      if (replace) replacement = b.addBuff(fang, { key: original.key, source: other, mods: { defFlat: 17 } });
    });
    step(5);
    assert.equal(fang.blocking.length, 2);
    const [first, last] = fang.blocking;
    assert.equal(fang.s.blockCnt, 2);
    assert.ok(fang.s.def > fang.base.def);
    assert.deepEqual(released, []);
    fang.skill.stop();
    assert.deepEqual(released, [[last.id, 1, fang.base.def, 1]]);
    assert.equal(first.blockedBy, fang);
    assert.equal(last.blockedBy, null);
    assert.equal(b.removeBuff(fang, original), 0);
    const expected = [1, fang.base.def + (replace ? 17 : 0), 1];
    assert.deepEqual(stats(), expected);
    step();
    assert.deepEqual(stats(), expected);
    assert.equal(released.length, 1);
    assert.equal(fang.findBuff(original.key), replacement ?? null);
    if (replace) assert.equal(replacement.source, other);
    assert.equal(b.errorCount, 0);
    h.invariants();
  }
});
