import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

const data = getVersionData('act3autochess@V3_1_1');
const dt = 143165440 / 2 ** 32;
after(() => { setGameData(null); resetData(); });

// 战争技艺: an empty override key falls back to the damage buff key, then
// independentCharacterSource separates the two cards, even at the same tier.
function board(tier) {
  setGameData(data);
  const h = makeBattle({
    data: new DataSource(data), modeId: 'mode_multi_abyss', round: 6, autoFinish: false,
    units: [1, 2].map(uid => ({ uid, chessId: 'chess_char_4_04_' + tier, row: 9 + uid, col: 5 })),
  });
  h.b.start();
  const target = row => h.spawn('enemy_1046_agent', { pos: [row, 7], mods: { hpMul: 100, speedMul: 0 } });
  return { ...h, caster: h.unit(1), second: h.unit(2), x: target(10), y: target(11) };
}

const mark = (target, source) => target.findBuff('veen:war:' + source.id);

test('Veen main hits stack only on the same holder and from the same card', () => {
  for (const tier of ['a', 'b']) {
    const { b, caster, second, x, y, step, invariants } = board(tier);
    // Inject confirmed impacts without giving either caster stored energy.
    let attackId = 0;
    const hit = (src, dst) => src.profile.onEachHit(b, src, dst, { kind: 'main', attackId: ++attackId });
    hit(caster, x);
    const first = mark(x, caster);
    assert.equal(first.source, caster);
    assert.deepEqual([first.duration, first.timeLeft, first.stacks], [5, 5, 1]);
    assert.equal(mark(x, second), null);
    assert.equal(mark(y, caster), null);
    step();
    hit(second, x);
    hit(caster, y);
    const other = mark(x, second), separate = mark(y, caster);
    assert.equal(other.source, second);
    assert.equal(separate.source, caster);
    assert.deepEqual([first.timeLeft, other.timeLeft, separate.timeLeft], [5 - dt, 5, 5]);
    step();
    hit(caster, x);
    assert.equal(mark(x, caster), first);
    assert.deepEqual([first.stacks, other.stacks, separate.stacks], [2, 1, 1]);
    assert.deepEqual([first.timeLeft, other.timeLeft, separate.timeLeft], [5, 5 - dt, 5 - dt]);
    assert.equal(b.removeBuff(x, first), 1);
    assert.equal(mark(x, caster), null);
    assert.equal(mark(x, second), other);
    assert.equal(mark(y, caster), separate);
    step();
    assert.equal(other.timeLeft, 5 - 2 * dt);
    assert.equal(separate.timeLeft, 5 - 2 * dt);
    assert.equal(b.errorCount, 0);
    invariants();
  }
});
