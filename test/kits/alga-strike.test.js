import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function start({ grade = 'a', dir = 'RIGHT', aspd = 100, skill = true, round = 9, version = 'act3autochess@V3_1_1' } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const id = version === 'act3autochess@V3_1' ? '3_26_' : '3_25_';
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round, autoFinish: false, hooks: [], units: [
    { uid: 1, chessId: 'chess_char_' + id + grade, skillIndex: 0, row: 10, col: 4, dir },
  ] });
  const { b, step } = h;
  b.start();
  const u = h.unit(1);
  const spawn = atkMul => {
    const e = h.spawn('enemy_1045_hammer_2', { pos: dir === 'RIGHT' ? [10, 5] : [9, 4],
      mods: { defMul: 0, atkMul, speedMul: 0, hpMul: 100 } });
    e.atkCd = 999;
    return e;
  };
  const e = spawn(1);
  u.atkCd = 0;
  u.base.bat = 31 / 30;
  u.base.aspd = aspd;
  u.markDirty();
  if (skill) {
    u.skill.setSpTotal(u.skill.spCost);
    assert.ok(u.skill.activate('test'));
  }
  const hits = [];
  b.on('damageApplying', ({ source, target, dmg }) => {
    if (source === u) hits.push([b.tickCount, target.id, dmg.attackId, dmg.amount]);
  });
  assert.ok(h.runUntil(() => !!u.swing, 1));
  const first = b.tickCount - 1; // the harness has advanced past the start update
  return { b, step, spawn, u, e, hits, first };
}

test('Alga plays both S1 events at the starting speed and never swaps to a stronger late elite', () => {
  for (const grade of ['a', 'b']) for (const dir of ['RIGHT', 'DOWN']) for (const aspd of [100, 200]) {
    const { b, step, spawn, u, e, hits, first } = start({ grade, dir, aspd });
    const later = spawn(3);
    assert.ok(later.s.atk > e.s.atk);
    b.addBuff(u, { key: 'faster', mods: { aspd: 50 } });
    step(aspd === 100 ? 18 : 10);
    assert.deepEqual(hits.map(([tick]) => tick - first), aspd === 100 ? [10, 17] : [5, 9]);
    for (const [, target, attack, amount] of hits) {
      assert.equal(target, e.id);
      assert.ok(attack > 0 && attack === hits[0][2]);
      assert.ok(Math.abs(amount - u.s.atk * u.profile.unblockedScale * (grade === 'a' ? 1.25 : 1.45)) < 1e-6);
    }
    assert.deepEqual([u.stats.attacks, u.skill.activations, u.skill.spTotal], [1, 1, 0]);
    assert.equal(b.errorCount, 0);
  }
});

test('the second Alga event keeps a released block but cannot follow a different life or an interruption', () => {
  for (const reason of ['death', 'generation', 'stun', 'retreat', 'unblock']) {
    const { b, step, spawn, u, e, hits } = start();
    spawn(3);
    step(16);
    assert.equal(hits.length, 1);
    if (reason === 'death') b.kill(e);
    if (reason === 'generation') e.deploySeq++;
    if (reason === 'stun') b.applyStatus(u, 'stun', { duration: 1 });
    if (reason === 'retreat') { b.retreat(u); assert.ok(b.redeploy(u)); }
    if (reason === 'unblock') {
      e.x = u.x;
      assert.ok(b._checkBlock(e));
      b.releaseBlocked(u);
      e.x = 7;
    }
    step();
    assert.deepEqual(hits.map(x => x[1]), reason === 'unblock' ? [e.id, e.id] : [e.id], reason);
    assert.equal(b.errorCount, 0);
  }
});

test('Alga ordinary attacks stay single and legacy S1 strikes twice at once', () => {
  for (const opts of [{ skill: false }, { round: 14 }, { version: 'act3autochess@V3_1' }]) {
    const { step, hits } = start(opts);
    step(18);
    assert.equal(hits.length, opts.skill === false ? 1 : 2);
    assert.ok(hits.every(h => h[0] === hits[0][0]));
  }
});
