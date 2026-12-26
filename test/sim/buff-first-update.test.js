import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

const data = getVersionData('act3autochess@V3_1_1');
const dt = 143165440 / 2 ** 32;
after(() => { setGameData(null); resetData(); });

// The ordinary attack mark has a five-second blackboard lifetime in both tiers.
// Only the point of application is varied. Neither holder is being traversed
// when the mark is added.
test('a cross-holder addition debits on the first actual visit to the recipient', () => {
  for (const tier of ['a', 'b']) {
    setGameData(data);
    const h = makeBattle({
      data: new DataSource(data), modeId: 'mode_multi_abyss', round: 6, autoFinish: false,
      units: [{ uid: 1, chessId: 'chess_char_4_04_' + tier, row: 10, col: 5 }],
    });
    const { b, step } = h;
    b.start();
    const caster = h.unit(1);
    const [early, middle, late] = [9, 10, 11].map(row =>
      h.spawn('enemy_1046_agent', { pos: [row, 7], mods: { hpMul: 100, speedMul: 0 } }));
    const key = 'veen:war:' + caster.id;
    const life = () => [early, late].map(e => e.findBuff(key)?.timeLeft);
    const visits = [];
    step();
    assert.deepEqual(life(), [undefined, undefined]);
    for (const e of [early, middle, late]) {
      b.addBuff(e, { key: 'probe', duration: dt, onTick() {
        visits.push(e.id);
        if (e !== middle) return;
        for (const target of [early, late]) {
          caster.profile.onEachHit(b, caster, target, { kind: 'main', attackId: target.id });
        }
        visits.push(life());
      } });
    }
    step();
    assert.deepEqual(visits, [early.id, middle.id, [5, 5], late.id]);
    assert.deepEqual(life(), [5, 5 - dt]);
    step();
    assert.deepEqual(life(), [5 - dt, 5 - 2 * dt]);
    assert.equal(b.errorCount, 0);
    h.invariants();
  }
});
