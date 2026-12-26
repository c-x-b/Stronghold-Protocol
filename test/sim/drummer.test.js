import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

after(resetData);
const drummer = 'enemy_1376_ltndru';
const area = 'enemy_ltndru[AOE]';
function setup({ key = drummer, blocked = false, version = 'act3autochess@V3_1_1', round = 5 } = {}) {
  const guard = chessRec({ id: 'guard', profession: 'TANK', stats: {
    atk: 0, maxHp: 1e6, def: 0, res: 0, blockCnt: blocked ? 1 : 0,
  }, rangeGrid: [[0, 0]], skill: null });
  const h = makeBattle({
    data: new DataSource({ ...getVersionData(version), chess: { guard } }),
    modeId: 'mode_multi_abyss', round, content: 'generic', extraContent: [enemies], autoFinish: false,
    units: [{ chessId: 'guard', row: 9, col: blocked ? 8 : 7, uid: 1 }, { chessId: 'guard', row: 9, col: 4, uid: 2 }],
  });
  h.step(10);
  const { b } = h;
  const e = h.spawn(key, { pos: [9, 8], route: { start: [9, 8], end: [9, 8], steps: [{ t: 'wait', s: 999 }] } });
  const hits = [], shots = new Set();
  b.on('projectileStep', ({ projectile }) => { if (projectile.source === e) shots.add(projectile); });
  b.on('damaged', ({ source, target, dmg }) => {
    if (source === e) hits.push([target.uid, dmg.type, dmg.applyWay, !!dmg.isProjectile]);
  });
  return { ...h, e, primary: h.unit(1), other: h.unit(2), hits, shots };
}

for (const key of [drummer, drummer + '_2']) {
  test(key + ' replaces shot three and only finds targets at buff expiry', () => {
    const { b, e, runUntil, step, shots, hits, primary, other } = setup({ key });
    assert.ok(runUntil(() => e.findBuff(area), 10));
    assert.equal(shots.size, 2);
    assert.ok([...shots].every(p => p.speed === 10));
    assert.equal(e.stats.attacks, 2);
    assert.deepEqual(hits, [[1, 'arts', 'RANGED', true], [1, 'arts', 'RANGED', true]]);
    // Six fixed steps are slightly shorter than the authored 0.2 seconds.
    step(6);
    assert.equal(hits.length, 2);
    assert.ok(b.moveRedeploy(primary, 9, 5));
    assert.ok(b.moveRedeploy(other, 9, 10));
    step();
    assert.deepEqual(hits.slice(2), [[2, 'arts', 'RANGED', false]]);
    assert.equal(other.s.maxHp - other.hp, e.s.atk);
    step(10);
    assert.equal(hits.length, 3);
    assert.equal(shots.size, 2);
    assert.deepEqual(b.errors, []);
  });
}

test('drummer retains a full charge through silence and includes the blocker once', () => {
  const { b, e, runUntil, step, hits, primary } = setup({ blocked: true });
  b.applyStatus(e, 'silence', { duration: 10 });
  assert.ok(runUntil(() => hits.length === 3, 9));
  assert.equal(e.blockedBy, primary);
  assert.equal(e.stats.attacks, 3);
  b.removeStatus(e, 'silence');
  assert.ok(runUntil(() => e.findBuff(area), 4));
  step(8);
  assert.equal(e.stats.attacks, 3);
  assert.deepEqual(hits.slice(3), [[1, 'arts', 'RANGED', false]]);
  assert.deepEqual(b.errors, []);
});

test('non-lethal unblock does not cancel a selected beat or reserve its initial blocker', () => {
  const { b, e, runUntil, step, hits, primary, other } = setup({ blocked: true });
  assert.ok(runUntil(() => e.swing?.strike, 10));
  assert.equal(e.blockedBy, primary);
  b.releaseBlocked(primary);
  assert.ok(b.moveRedeploy(primary, 9, 5));
  assert.ok(runUntil(() => e.findBuff(area), 2));
  assert.ok(b.moveRedeploy(other, 9, 9));
  step(7);
  assert.deepEqual(hits.slice(2), [[2, 'arts', 'RANGED', false]]);
  assert.deepEqual(b.errors, []);
});

test('control just before the drummer event cuts the cast without refunding its charge', () => {
  const { b, e, runUntil, step, hits } = setup();
  assert.ok(runUntil(() => e.swing?.strike && e.swing.at === b.tickCount, 10));
  b.applyStatus(e, 'stun', { duration: 0.5 });
  step(12);
  assert.ok(!e.findBuff(area));
  assert.equal(hits.length, 2);
  assert.ok(runUntil(() => hits.length === 3, 4));
  assert.equal(e.stats.attacks, 3);
  assert.deepEqual(b.errors, []);
});

test('a deployment replaced during a drum beat is not hit by the old selection', () => {
  const { b, e, runUntil, step, hits, primary, other } = setup();
  assert.ok(runUntil(() => e.findBuff(area), 10));
  assert.ok(b.moveRedeploy(other, 9, 9));
  let replaced;
  b.on('damaged', ({ source, target }) => {
    if (source !== e || replaced) return;
    replaced = target === primary ? other : primary;
    b.retreat(replaced);
    b.redeploy(replaced, { free: true });
  });
  step(8);
  assert.ok(replaced?.alive && replaced.deployed);
  assert.equal(hits.length, 3);
  assert.deepEqual(b.errors, []);
});

test('the drummer keeps the legacy attack outside regulation waves', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }]) {
    const { e, runUntil, hits } = setup(opts);
    assert.ok(runUntil(() => hits.length >= 3, 10));
    assert.equal(e.stats.attacks, 3);
    assert.equal(hits[2][3], true);
  }
});
