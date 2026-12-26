import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(resetData);
const tank = 'enemy_1272_nhtank';
function field({ version = 'act3autochess@V3_1_1', key = tank, distance = 1.9, ...opts } = {}) {
  const raw = getVersionData(version);
  const wall = chessRec({ id: 'wall', skill: null, stats: { blockCnt: 3, atk: 0, def: 0, maxHp: 100000 } });
  const h = makeBattle({
    data: { ...raw, chess: { wall } }, content: 'generic', extraContent: [enemies],
    units: [{ uid: 1, chessId: 'wall', row: 10, col: 6 }],
    modeId: 'mode_multi_abyss', round: 6, autoFinish: false, ...opts,
  });
  const { b } = h;
  b.start();
  const pos = [10, 6 + distance];
  const e = h.spawn(key, { pos, route: { start: pos, end: pos, steps: [{ t: 'wait', s: 999 }] } });
  const u = h.unit(1), hits = [], shots = [], zones = [];
  const a = e.mem.ab.list[0];
  b.on('attack', ({ attacker }) => {
    if (attacker !== e) return;
    const p = b.projectiles.list.find(p => p.source === e);
    shots.push([b.tickCount, p?.speed, a.sp]);
  });
  b.on('damaged', ({ source, amount, dmg }) => {
    if (source === e && dmg.isAttack) hits.push([b.tickCount, amount, dmg.isProjectile]);
    if (dmg.tags.includes('pollution')) zones.push(amount);
  });
  const fire = () => {
    const n = shots.length;
    assert.ok(h.runUntil(() => shots.length > n, 6), JSON.stringify({ key, version, ...opts }));
    assert.equal(b.errorCount, 0);
    return shots.at(-1);
  };
  return { ...h, e, u, a, hits, shots, zones, fire };
}

test('unblocked skill and ordinary main shells fly at 4 while SP and the pollution zone stay on release', () => {
  const { fire, hits, zones, step } = field();
  for (const [i, sp] of [0, 1, 2, 0].entries()) {
    const [release, speed, left] = fire();
    assert.deepEqual([speed, left], [4, sp]);
    step(13);
    assert.equal(hits.length, i);
    step();
    assert.deepEqual(hits[i], [release + 14, 750, true]);
  }
  assert.ok(zones.length && zones.every(amount => amount === 50));
});

test('the launched shell keeps its ranged multiplier across block, release and reblock', () => {
  const { b, u, e, fire, hits, step } = field();
  fire();
  e.x = u.x;
  step(4);
  assert.equal(e.blockedBy, u);
  b.releaseBlocked(u);
  assert.equal(e.blockedBy, null);
  step(10);
  assert.equal(e.blockedBy, u);
  assert.equal(hits[0][1], 750);
  for (const amount of [1500, 1500, 750]) {
    const [release, speed] = fire();
    assert.equal(speed, undefined);
    assert.deepEqual(hits.at(-1), [release, amount, false]);
  }
});

test('interruption prevents release, source death allows flight and target replacement invalidates it', () => {
  for (const replace of [false, true]) {
    const { b, u, e, a, fire, hits, shots, step } = field();
    step();
    assert.ok(e.swing);
    b.applyStatus(e, 'stun', { duration: 1 });
    step(25);
    assert.equal(shots.length, 0);
    assert.equal(a.sp, 2);
    fire();
    if (replace) {
      b.retreat(u);
      assert.ok(b.redeploy(u, { free: true }));
    } else b.kill(e);
    step(15);
    assert.equal(hits.length, replace ? 0 : 1);
    assert.equal(b.errorCount, 0);
  }
});

test('the existing projectile threshold, higher grade and other rulesets are preserved', () => {
  for (const distance of [0.75, 0.751, 1.29, 1.31]) {
    const { fire, hits } = field({ distance });
    const [, speed] = fire();
    assert.equal(speed, distance > 0.75 ? 4 : undefined);
    assert.equal(hits.length, distance > 0.75 ? 0 : 1);
  }
  assert.ok(!field({ kind: 'boss' }).e.profile.unblockedShot);
  for (const opts of [{ key: tank + '_2' }, { version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_multi' }]) {
    assert.equal(field(opts).fire()[1], 10);
  }
});
