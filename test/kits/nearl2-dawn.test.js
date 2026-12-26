import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', combo = true, skillIndex = 1, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 12, autoFinish: false, hooks: [], units: [
    { uid: 1, row: 10, col: 4, chessId: 'chess_char_6_05_' + grade, skillIndex },
    { uid: 2, row: 10, col: 2, chessId: combo ? 'chess_char_1_04_a' : 'chess_char_1_07_a' },
  ], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1), prev = h.unit(2);
  assert.equal(u.def.charId, 'char_1014_nearl2');
  b.retreat(u);
  b.retreat(prev);
  assert.ok(b.redeploy(prev, { free: true }));
  const enemy = (col = 5) => h.spawn('enemy_1046_agent', { pos: [10, col], mods: { hpMul: 100, speedMul: 0 } });
  const hits = [];
  b.on('damaged', ({ target, source, dmg }) => {
    if (source === u) hits.push({ id: target.id, stunned: !!target.findBuff('stun'), dmg });
  });
  const deploy = () => {
    assert.ok(b.redeploy(u, { free: true }));
    assert.equal(b.errorCount, 0);
  };
  return { u, b, enemy, hits, deploy };
}

test('Radiant Nearl S2 stuns before main deployment damage and after the optional combo hit', () => {
  for (const grade of ['a', 'b']) for (const combo of [false, true]) {
    const { u, enemy, hits, deploy } = field({ combo, grade });
    const e = enemy();
    deploy();
    assert.deepEqual(hits.map(h => h.stunned), combo ? [false, true] : [true]);
    assert.ok(hits.every(h => h.dmg.type === 'true' && h.dmg.amount > 0));
    if (combo) {
      assert.equal(hits[0].dmg.amount, hits[1].dmg.amount);
      assert.equal(hits[0].dmg.applyWay, 'MELEE');
      assert.equal(hits[0].dmg.attackType, 'NORMAL');
    }
    assert.equal(e.findBuff('stun').duration, u.def.talents[0].bb.stun);
  }
});

test('a lethal combo stops the sequence, stun immunity does not prevent damage', () => {
  const { enemy, hits, deploy } = field();
  const dead = enemy(), immune = enemy();
  dead.hp = 1;
  immune.def = { ...immune.def, immune: new Set(['stun']) };
  deploy();
  assert.ok(!dead.alive);
  assert.deepEqual(hits.map(h => h.id), [dead.id, immune.id, immune.id]);
  assert.ok(hits.every(h => !h.stunned));
  assert.ok(!immune.findBuff('stun'));
});

test('Dawn retains its old order for S1, other versions and rules', () => {
  for (const opts of [{ skillIndex: 0 }, { version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_multi_normal' }]) {
    const { enemy, hits, deploy } = field(opts);
    const e = enemy();
    deploy();
    assert.deepEqual(hits.map(h => h.stunned), [false, false]);
    assert.ok(e.findBuff('stun'));
  }
});
