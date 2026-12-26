import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 11, autoFinish: false, hooks: [], units: [
    { uid: 1, chessId: 'chess_char_5_22_' + grade, skillIndex: 0, row: 10, col: 4 },
  ], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1), hits = [];
  const target = (x = 5) => h.spawn('enemy_test', { pos: [10, x], def: enemyRec({ hp: 20000, speed: 0, atk: 0 }) });
  b.on('damaged', c => { if (c.source === u) hits.push(c); });
  return { ...h, u, hits, target, shots: b.projectiles,
    fly(n = 1) { for (let i = 0; i < n; i++) { b.tickCount++; b.projectiles.update(b.dt); } } };
}

test('Acrbot death checks both motions once at the original tile on update 22, using launch ATK', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, target, shots, hits, fly } = field({ grade });
    const leaving = target(), staying = target(5.65);
    const amount = u.s.atk * 1.5;
    b.kill(u);
    assert.equal(shots.list.length, 1);
    assert.equal(hits.length, 0);
    fly(21);
    assert.equal(hits.length, 0);
    leaving.x = 5.8;
    const late = target(3);
    late.motion = 'FLY';
    assert.ok(b.redeploy(u, { tile: [10, 8], free: true }));
    assert.equal(u.tileC, 8);
    b.addBuff(u, { key: 'new', mods: { atkPct: 3 } });
    const replacement = target(8);
    fly();
    assert.deepEqual(hits.map(c => c.target.id), [staying.id, late.id]);
    for (const { dmg, target: t } of hits) {
      assert.deepEqual([dmg.type, dmg.attackType, dmg.applyWay, dmg.amount], ['arts', 'NORMAL', 'NONE', amount]);
      assert.equal(t.findBuff('stun').duration, 5);
    }
    assert.equal(leaving.findBuff('stun'), null);
    assert.equal(replacement.findBuff('stun'), null);
    fly(5);
    assert.equal(hits.length, 2);
    assert.equal(b.errorCount, 0);
  }
});

test('an enemy replaced during the stop cannot take the previous life’s stun or an old area hit', () => {
  const { b, u, target, hits, fly } = field();
  const a = target(), other = target(3);
  b.on('damaged', c => { if (c.target === a) { a.deploySeq++; other.deploySeq++; } });
  b.kill(u);
  fly(22);
  assert.equal(hits.length, 1);
  assert.equal(a.findBuff('stun'), null);
  assert.equal(other.findBuff('stun'), null);
});

test('Acrbot retreat does not launch, and other versions and modes keep immediate damage', () => {
  const h = field();
  h.target();
  h.b.retreat(h.u);
  assert.equal(h.shots.list.length, 0);
  assert.equal(h.hits.length, 0);
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const { b, u, target, hits, shots } = field(opts);
    target();
    b.kill(u);
    assert.equal(hits.length, 1);
    assert.equal(shots.list.length, 0);
  }
});
