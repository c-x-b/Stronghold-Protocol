import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { canTargetEnemy, enemyStealthed, stealthOffKey } from '../../server/sim/targeting.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

after(resetData);
const keys = ['enemy_1288_duskls', 'enemy_1288_duskls_2', 'enemy_1292_duskld'];
const off = stealthOffKey('ab:ember');

function field(key = keys[0], { version = 'act3autochess@V3_1_1', custom, ...opts } = {}) {
  const raw = getVersionData(version);
  const wall = chessRec({ id: 'wall', stats: { atk: 0, maxHp: 1e6, blockCnt: 1 }, skill: null });
  const h = makeBattle({ data: { ...raw, chess: { wall } }, modeId: 'mode_multi_abyss', round: 11,
    autoFinish: false, content: 'generic', extraContent: [enemies], ...opts,
    units: [{ uid: 1, chessId: 'wall', row: 10, col: 5 }] });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.atkCd = 999;
  const spawn = () => b.spawnEnemy(key, { pos: [10, 5], route: { start: [10, 8], end: [10, 2] },
    mods: { speedMul: 0 }, _scheduled: true, inTotal: true, ...(custom ? { def: { ...raw.enemies[key] } } : {}) });
  const e = spawn();
  b._checkBlock(e);
  assert.equal(e.blockedBy?.id, u.id);
  const visible = expected => {
    assert.equal(canTargetEnemy(u, e, u.profile), expected);
    assert.equal(b.foesInRadius(e.x, e.y, 1).includes(e), expected);
  };
  const check = () => { assert.equal(b.errorCount, 0); h.invariants(); };
  return { ...h, u, e, spawn, visible, check };
}

test('the old block is released once before Prop stealth, without opening a reentrant contact', () => {
  for (const key of keys) {
    const { b, e, u, spawn, visible, step, check } = field(key);
    const next = spawn();
    const events = [];
    b.on('unblocked', ({ enemy }) => {
      if (enemy !== e) return;
      events.push([!!e.blockedBy, !!e.findBuff('ab:ember'), !!b._checkBlock(e)]);
    });
    b.kill(e, u);
    assert.deepEqual(events, [[false, false, false]]);
    assert.equal(e.findBuff(off), null);
    step(28);
    assert.equal(next.blockedBy, u);
    assert.ok(e.s.flags.invulnerable);
    visible(false);
    step(4);
    assert.ok(!e.s.flags.untargetable && !e.blockedBy);
    assert.equal(e.hp, key === keys[2] ? 10 : 5);
    visible(false);
    b.addBuff(e, { key: 'detector', flags: { reveal: true } });
    visible(true);
    b.removeBuff(e, 'detector');
    step(61);
    visible(false);
    check();
  }
});

test('a new Prop contact lifts stealth and a nonlethal release restarts its own three seconds', () => {
  const { b, e, u, visible, step, check } = field();
  b.kill(e);
  step(33);
  assert.equal(e.blockedBy, u);
  visible(true);
  b.releaseBlocked(u);
  assert.ok(e.findBuff(off));
  b._checkBlock(e);
  assert.equal(e.blockedBy, u);
  step(5);
  b.applyStatus(u, 'stun', { duration: 5 });
  b.retreat(u);
  step(89);
  visible(true);
  step(2);
  visible(false);
  check();
});

test('a late release in one Prop life cannot expose the next Prop or erase unrelated reveals', () => {
  const { b, e, u, visible, step, check } = field();
  b.kill(e);
  step(322);
  assert.equal(e.blockedBy, u);
  b.retreat(u);
  assert.ok(e.findBuff(off));
  step(12);
  assert.equal(e.form, 'revived');
  b.addBuff(e, { key: 'other', flags: { reveal: true }, persist: true });
  b.kill(e);
  step(32);
  assert.equal(e.form, 'husk');
  visible(true);
  b.removeBuff(e, 'other');
  assert.ok(enemyStealthed(e));
  visible(false);
  check();
});

test('other versions and replacement records keep the legacy release order; the puppet never hides', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { version: 'act3autochess@V3_1_2' },
    { modeId: 'mode_multi_normal' }, { round: 14 }, { kind: 'unite' }, { custom: true }]) {
    const { b, e, check } = field(keys[0], opts);
    b.kill(e);
    assert.ok(e.findBuff(off));
    check();
  }
  const { b, e, step, check } = field('enemy_9010_acpupp');
  b.kill(e);
  step(32);
  assert.ok(e.s.flags.unblockable && !e.s.flags.stealth);
  check();
});
