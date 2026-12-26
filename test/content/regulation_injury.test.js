import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

after(resetData);
const { config, enemies } = getVersionData('act3autochess@V3_1_1');
const guard = chessRec({ id: 'guard', skill: null, stats: { maxHp: 100000, atk: 0, blockCnt: 1 } });
const data = new DataSource({ config, chess: { guard }, enemies });
function lane(key, { pos = [9, 2], tiles = [[9, 6]], route, ...opts } = {}) {
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 4, content: 'full', autoFinish: false,
    units: tiles.map(([row, col], i) => ({ uid: i + 1, chessId: 'guard', row, col })),
    enemies: [{ key, pos, route, mods: { speedMul: 0 } }], ...opts });
  h.b.start();
  h.step(2);
  return { h, b: h.b, e: h.enemy(), u: h.unit(1) };
}

const scout = 'enemy_1402_tgshd_2';
test('Expose accepts physical, arts and true injuries but not HP loss or an absent attacker', () => {
  for (const type of ['phys', 'arts', 'true']) {
    const { b, u, e } = lane(scout);
    const hit = { source: u, target: e, amount: 500, type };
    b.dealHPLose(hit);
    b.dealDamage({ ...hit, source: null });
    assert.ok(!u.findBuff('ab:exposed'));
    b.dealDamage(hit);
    b.dealDamage(hit);
    assert.equal(u.s.dmgTakenMul, 1.2);
    b.retreat(u);
    assert.ok(b.redeploy(u, { tile: [9, 6] }));
    assert.ok(!u.findBuff('ab:exposed'));
    b.applyStatus(e, 'silence', { duration: 2 });
    b.dealDamage(hit);
    assert.ok(!u.findBuff('ab:exposed'));
    assert.equal(b.errorCount, 0);
  }
});

test('other modes retain the scout damaged hook', () => {
  const { b, u, e } = lane(scout, { round: 14 });
  b.dealHPLose({ source: u, target: e, amount: 10 });
  assert.ok(u.findBuff('ab:exposed'));
});

const terminal = 'enemy_10077_mpbarr', cart = 'enemy_10073_mpcar';
test('Spawn occupies 75 steps and only begins its five second cooldown at cast exit', () => {
  const { h, b, e } = lane(terminal);
  const casting = () => !!e.findBuff('ab:channel');
  h.step(90 - b.tickCount);
  assert.equal(casting(), false);
  h.step();
  assert.ok(casting());
  h.step(27);
  assert.ok(!h.enemy(cart));
  h.step();
  assert.ok(h.enemy(cart));
  h.step(165 - b.tickCount);
  assert.ok(casting());
  h.step();
  assert.equal(casting(), false);
  h.step(149);
  assert.equal(casting(), false);
  h.step();
  assert.ok(casting());
  h.step(28);
  assert.equal(h.enemies().filter(x => x.defId === cart).length, 2);
  assert.equal(b.errorCount, 0);
});

test('Spawn inherits move checkpoints only, keeps the wave open, and never transfers the bounty', () => {
  const { h, b, e } = lane(terminal, { autoFinish: true });
  e.mods = { speedMul: 0, bountyId: 123, bountyCoins: 10 };
  e.route.legs = [{ t: 'wait', time: 99 }, { t: 'move', r: 10, c: 3 }, { t: 'disappear' },
    { t: 'appear', r: 8, c: 4 }, { t: 'move', r: 9, c: 10, final: true }];
  h.step(119 - b.tickCount);
  const child = h.enemy(cart);
  assert.deepEqual([child.y, child.x], [Math.fround(e.y - 0.05), e.x]);
  assert.deepEqual(child.route.legs.map(l => [l.t, l.r, l.c]), [['move', 10, 3], ['move', 9, 10]]);
  assert.equal(e.route.legs.length, 5);
  assert.ok(!child.mods.bountyId && !child.mods.bountyCoins);
  b.kill(e);
  h.step();
  assert.ok(!b.finished && child.alive);
  b.kill(child);
  h.step();
  assert.ok(b.finished);
});

test('a dead terminal cannot finish a pending zero-delay summon, stun cancels before the event', () => {
  for (const at of [117, 118]) {
    const { h, b, e } = lane(terminal);
    h.step(at - b.tickCount);
    b.kill(e);
    h.step(3);
    assert.ok(!h.enemy(cart));
  }
  const { h, b, e } = lane(terminal);
  h.step(117 - b.tickCount);
  b.applyStatus(e, 'stun', { duration: 1 });
  h.step(10);
  assert.ok(!e.findBuff('ab:channel') && !h.enemy(cart));
});

test('Spawn waits out silence and ordinary attacks, a blocker leaving cannot cancel it', () => {
  const { h, b, e, u } = lane(terminal);
  b.applyStatus(e, 'silence', { duration: 4 });
  h.step(95);
  assert.ok(!e.findBuff('ab:channel'));
  e.x = u.x;
  b._checkBlock(e);
  assert.ok(h.runUntil(() => e.swing, 1));
  assert.ok(h.runUntil(() => e.findBuff('ab:channel'), 3));
  assert.ok(!e.swing);
  b.retreat(u);
  h.step(28);
  assert.ok(h.enemy(cart));
  const old = lane(terminal, { round: 14 });
  old.h.step(130);
  assert.ok(!old.h.enemy(cart));
});

const hunter = 'enemy_2135_shkrbt';
function hit(b, e, source) {
  b.dealDamage({ source, target: e, amount: 50, type: 'true' });
}

test('the hunter seeks the nearest reachable tile around the source, cancelling its own wind-up', () => {
  const { b, e, u } = lane(hunter, { tiles: [[9, 6], [9, 5]] });
  hit(b, e, null);
  b.dealHPLose({ source: u, target: e, amount: 10 });
  assert.equal(e.x, 2);
  e.swing = { targets: [u], at: b.tickCount + 30 };
  e.atkEnd = b.tickCount + 60;
  e.atkCd = 1;
  hit(b, e, u);
  assert.deepEqual([e.y, e.x], [9, 5]);
  assert.ok(!e.swing && e.atkEnd === -1 && !e.atkCd);
  assert.equal(e.route.pts, null);
  assert.equal(e.blockedBy?.uid, 2);
  assert.equal(b.errorCount, 0);
});

test('Blink rejects the winning same tile and retries immediately, then cools down for 30 seconds', () => {
  const { h, b, e, u } = lane(hunter, { tiles: [[9, 6], [9, 10]] });
  const far = h.unit(2);
  e.x = 5;
  hit(b, e, u);
  assert.equal(e.x, 5);
  e.x = 2;
  hit(b, e, u);
  hit(b, e, far);
  assert.equal(e.x, 5);
  h.step(899);
  hit(b, e, far);
  assert.equal(e.x, 5);
  h.step();
  hit(b, e, far);
  assert.equal(e.x, 9);
});

test('Blink cannot select exits, disconnected squares or a second ring', () => {
  const { b, e, u } = lane(hunter, { tiles: [[10, 6]] });
  e.y = 10;
  const g = b.grid;
  g.tiles[g.key(10, 5)] = { ...g.tile(10, 5), key: 'tile_end' };
  for (let r = 9; r <= 11; r++) for (let c = 5; c <= 7; c++) {
    if (r !== 10 || c !== 5) g.setObstacle(r, c, true);
  }
  hit(b, e, u);
  assert.equal(e.x, 2);
  for (const r of [9, 11]) g.setObstacle(r, 5, false);
  hit(b, e, u);
  assert.deepEqual([e.y, e.x], [9, 5]);
});

test('Blink reads current blocking and displacement even on the same step, with no cross-mode changes', () => {
  for (const round of [11, 14]) {
    const { h, b, e, u } = lane(hunter, { round, pos: [9, 5], tiles: [[9, 9], [9, 5]] });
    b._checkBlock(e);
    assert.equal(e.blockedBy?.uid, 2);
    hit(b, e, u);
    assert.equal(e.x, 5);
    b.retreat(h.unit(2));
    b._unbalance(e, 0.1);
    hit(b, e, u);
    assert.equal(e.x, 5);
    h.step(4);
    hit(b, e, u);
    assert.equal(e.x, round === 11 ? 8 : 5);
  }
});

test('releasing the blocker before the damage callback permits Blink on that same step', () => {
  const { b, e, u, h } = lane(hunter, { pos: [9, 5], tiles: [[9, 9], [9, 5]] });
  b._checkBlock(e);
  assert.equal(e.blockedBy?.uid, 2);
  b.retreat(h.unit(2));
  hit(b, e, u);
  assert.equal(e.x, 8);
});

const plant = 'enemy_10003_trwlpl_2';
function meal(options = {}) {
  const group = lane(plant, { tiles: [[9, 6], [10, 6]], ...options });
  const { h, b, e } = group;
  e.x = 5;
  h.step();
  assert.ok(e.findBuff('ab:channel'));
  return { ...group, event: b.tickCount + 23 };
}

test('Devour locks just one card before its death hooks, then Eat resets the full respawn timer', () => {
  const { b, h, e, u, event } = meal();
  const twin = h.unit(2);
  let rescued;
  b.on('death', ({ unit }) => { if (unit === u) rescued = b.redeploy(u); });
  h.step(23);
  assert.equal(b.tickCount, event);
  assert.ok(u.alive);
  h.step();
  assert.ok(!u.alive && twin.alive);
  assert.equal(rescued, false);
  assert.equal(u.mem.devouredBy, e);
  b.kill(twin);
  assert.ok(b.redeploy(twin));
  u.respawnAt = b.time;
  h.step(599);
  assert.equal(b.tickCount, event + 600);
  assert.equal(b._isRespawnCardReady(u), false);
  assert.equal(b.redeploy(u), false);
  h.step();
  assert.ok(!u.mem.devouredBy && !u.alive);
  assert.ok(!e.findBuff('ab:channel'));
  assert.equal(u.respawnAt, (event + 600) / 30 + u.base.respawnTime);
  assert.equal(b._isRespawnCardReady(u), false);
  assert.equal(b.errorCount, 0);
});

test('death just before Eat completes releases once without resetting or instantly redeploying', () => {
  const { h, b, e, u } = meal();
  h.step(24);
  u.respawnAt = b.time + 1;
  h.step(599);
  assert.ok(u.mem.devouredBy);
  b.kill(e);
  assert.ok(!u.mem.devouredBy && !u.alive);
  assert.equal(u.respawnAt, b.time + 1);
  h.step(29);
  assert.ok(!b._isRespawnCardReady(u));
  h.step();
  assert.ok(u.alive || b._isRespawnCardReady(u));
});

test('Devour cannot swallow a replacement life, an interrupted attack or a distant card', () => {
  for (const interrupt of [true, false]) {
    const { h, b, e, u } = meal();
    h.step(23);
    if (interrupt) b.applyStatus(e, 'stun', { duration: 1 });
    else {
      b.retreat(u);
      assert.ok(b.redeploy(u));
    }
    h.step(2);
    assert.ok(u.alive && !u.mem.devouredBy);
  }
  const { e, h } = lane(plant);
  e.x = 4.99;
  h.step(60);
  assert.ok(!e.findBuff('ab:channel'));
  const old = lane(plant, { round: 14, pos: [9, 5] });
  old.h.step(90);
  assert.ok(old.u.alive);
});

test('a blocker leaving Devour and a battle ending during Eat leave no stale holder', () => {
  const { h, b, e, u } = meal();
  e.x = 6;
  b._checkBlock(e);
  assert.equal(e.blockedBy?.uid, 1);
  b.retreat(u);
  h.step(25);
  assert.ok(!u.mem.devouredBy);
  const next = meal();
  next.h.step(24);
  assert.ok(next.u.mem.devouredBy);
  next.b.forceEnd('timeout');
  assert.ok(!next.u.mem.devouredBy);
});

test('the holder exists during the kill callback and is removed if a rescue prevents death', () => {
  const { h, b, e, u } = meal();
  let held = false;
  b.on('kill', ({ victim }) => {
    if (victim !== u) return;
    held = u.mem.devouredBy === e;
    u.hp = 1;
  });
  h.step(24);
  assert.ok(held && u.alive && !u.mem.devouredBy);
  assert.ok(!e.findBuff('ab:channel'));
  assert.equal(b.errorCount, 0);
});
