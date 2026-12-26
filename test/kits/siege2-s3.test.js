import { after, test } from 'node:test';
import { acquireTargets, effectiveProfile } from '../../server/sim/ai.js';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ version = 'act3autochess@V3_1_1', grade = 'a', ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, autoFinish: false,
    units: [{
      uid: 1, row: 10, col: 4, chessId: 'chess_char_5_14_' + grade, skillIndex: 2, dir: 'RIGHT',
    }], ...opts });
  const { b, unit } = h;
  b.start();
  const u = unit(1);
  const enemy = (col = 3, row = 10) => h.spawn('enemy_1046_agent',
    { pos: [row, col], mods: { speedMul: 0, hpMul: 100, atkMul: 0 } });
  const targets = () => {
    b._buildEnemyIndex();
    return acquireTargets(b, u, effectiveProfile(u)).map(e => e.id);
  };
  assert.ok(u.skill.activate('test', { free: true }));
  assert.ok(h.runUntil(() => u.skill.active, 2));
  return { ...h, u, enemy, targets };
}

test('Siege S3 extends to the actual enemy blocked by a lion, not an unblocked neighbor on the same tile', () => {
  const { b, u, enemy, targets, step } = field();
  const a = enemy(), other = enemy();
  assert.ok(b._checkBlock(a));
  const lion = a.blockedBy;
  assert.equal(lion.ownerUnit, u);
  assert.ok(!b._checkBlock(other));
  step();
  assert.deepEqual(targets(), [a.id]);
  assert.ok(!u.extraRangeKeys);
  b.releaseBlocked(lion);
  assert.deepEqual(targets(), []);
  assert.ok(b._checkBlock(other));
  assert.deepEqual(targets(), [other.id]);
  b.retreat(lion);
  assert.deepEqual(targets(), []);
  assert.equal(b.errorCount, 0);
});

test('ordinary and friendly block candidates merge once before the grade and extra target cap', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, enemy, targets } = field({ grade });
    const overlap = enemy(5), far = enemy(), flank = enemy(4, 9), near = enemy(5);
    for (const e of [overlap, far, flank]) assert.ok(b._checkBlock(e));
    const extra = grade === 'a' ? 2 : 3;
    assert.equal(targets().length, extra);
    b.addBuff(u, { key: 'extra', mods: { maxTargets: 2 } });
    const flyer = enemy(5);
    flyer.motion = 'FLY';
    assert.deepEqual(new Set(targets()), new Set([overlap, far, flank, near].map(e => e.id)));
    assert.equal(targets().length, 4);
    assert.equal(b.errorCount, 0);
  }
});

test('Siege S3 includes other allied operators and respects the area around the caster', () => {
  const { b, u, enemy, targets, unit } = field({ units: [
    { uid: 1, chessId: 'chess_char_5_14_a', row: 10, col: 4, dir: 'RIGHT', skillIndex: 2 },
    { uid: 2, chessId: 'chess_char_1_06_a', row: 10, col: 3 },
    { uid: 3, chessId: 'chess_char_1_06_a', row: 10, col: 6 },
  ] });
  const a = enemy(), far = enemy(6);
  assert.ok(b._checkBlock(a) && b._checkBlock(far));
  assert.equal(a.blockedBy, unit(2));
  assert.equal(far.blockedBy, unit(3));
  assert.deepEqual(targets(), [a.id]);
  u.skill.end('test');
  assert.deepEqual(targets(), []);
});

test('older Siege S3 retains the extra tile selector', () => {
  for (const opts of [{ round: 14 }, { version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }]) {
    const { b, enemy, targets, step } = field(opts);
    const a = enemy(), other = enemy();
    assert.ok(b._checkBlock(a));
    step();
    assert.deepEqual(new Set(targets()), new Set([a.id, other.id]));
  }
});
