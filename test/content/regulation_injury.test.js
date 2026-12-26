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
