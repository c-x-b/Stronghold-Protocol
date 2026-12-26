import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { install as items } from '../../server/sim/content/items/battle.js';
import { makeBattle, chessRec, enemyRec } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field(grade = 'a', round = 9) {
  const raw = getVersionData('act3autochess@V3_1_1');
  setGameData(raw);
  const actor = chessRec({ id: 'actor', skill: { spCost: 80 }, rangeGrid: [[0, 0], [0, 1], [0, 2]] });
  const foe = enemyRec({ key: 'foe', speed: 0 });
  const h = makeBattle({
    content: 'lite', extraContent: [items], modeId: 'mode_multi_abyss', round, autoFinish: false,
    data: { ...raw, chess: { actor }, enemies: { foe } },
    units: [{ uid: 1, chessId: 'actor', row: 10, col: 3, items: ['chess_item_4_09_e_' + grade] },
      { uid: 2, chessId: 'actor', row: 10, col: 4 }],
  });
  const { b, unit } = h;
  b.start();
  const u = unit(1), other = unit(2);
  u.skill.setSpTotal(0);
  return { b, u, other, spawn: (c = 5) => h.spawn('foe', { pos: [10, c] }) };
}

test('drum grants once at actual knockout, even without a killer or after immediate revival', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, other, spawn } = field(grade);
    const gain = grade === 'a' ? 2 : 4;
    b.kill(spawn());
    assert.equal(u.skill.sp, gain);
    b.kill(spawn(9), u);
    assert.equal(u.skill.sp, gain);
    b.on('death', ({ unit }) => {
      if (unit === other) b.redeploy(other, { tile: [10, 9] });
    }, { priority: 10, once: true });
    b.kill(other);
    assert.ok(other.alive && other.tileC === 9);
    assert.equal(u.skill.sp, 2 * gain);
    b.kill(other);
    assert.equal(u.skill.sp, 2 * gain);
    assert.equal(b.errorCount, 0);
  }
});

test('drum ignores rescues, leaks, retreats, raid and expiry; a locked or dead owner cannot recover', () => {
  for (const reason of ['retreat', 'raid', 'expired']) {
    const { b, u, other, spawn } = field();
    b.on('kill', ({ victim }) => { victim.hp = 1; }, { once: true });
    b.dealDamage(null, other, { type: 'true', amount: 1e5 });
    assert.ok(other.alive);
    b.retreat(other, { reason, dying: true });
    b.leak(spawn());
    assert.equal(u.skill.sp, 0);
    assert.ok(u.skill.activate('test', { free: true }));
    b.kill(spawn());
    assert.equal(u.skill.sp, 0);
    u.skill.stop();
    b.kill(u);
    b.kill(spawn());
    assert.equal(u.skill.sp, 0);
    assert.equal(b.errorCount, 0);
  }
  const old = field('a', 14);
  old.b.retreat(old.other);
  assert.equal(old.u.skill.sp, 2);
});

test('releasing a block or replacing the drum holder cannot award SP to the new deployment', () => {
  const { b, u, other, spawn } = field();
  const e = spawn(4);
  for (let i = 0; i < 4; i++) b.step();
  assert.ok(e.blockedBy);
  b.releaseBlocked(e.blockedBy);
  assert.equal(e.blockedBy, null);
  const before = u.skill.sp;
  b.retreat(other, { reason: 'raid' });
  assert.equal(u.skill.sp, before);
  b.on('death', ({ unit }) => {
    if (unit !== e) return;
    b.retreat(u, { reason: 'raid' });
    b.redeploy(u);
    u.skill.setSpTotal(0);
  }, { priority: 10 });
  b.kill(e);
  assert.ok(u.alive);
  assert.equal(u.skill.sp, 0);
  assert.equal(b.errorCount, 0);
});
