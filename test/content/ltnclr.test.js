import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { Battle } from '../../server/sim/Battle.js';
import { chessRec, flatRoutes, flatStage, makeBattle } from '../helpers/battleHarness.js';

after(resetData);
const key = 'enemy_1375_ltnclr';
const boost = e => e.findBuff('reg:boost')?.mods.atkFinal ?? 0;

function field({ id = key, blockCnt = 1, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const raw = getVersionData(version);
  const guard = chessRec({ id: 'guard', stats: { atk: 0, maxHp: 1e6, blockCnt }, skill: null });
  const h = makeBattle({ data: { ...raw, chess: { guard } }, modeId: 'mode_multi_abyss', round: 5, autoFinish: false,
    content: 'generic', extraContent: [enemies], units: [{ uid: 1, chessId: 'guard', row: 10, col: 5 }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.atkCd = 999;
  const spawn = () => b.spawnEnemy(id, { pos: [10, 9], mods: { speedMul: 0 } });
  const e = spawn();
  const contact = () => { e.x = 5; b._checkBlock(e); };
  return { ...h, u, e, spawn, contact };
}

test('a block skips occupied beats without pausing or banking the musician’s clock', () => {
  for (const [from, to] of [[10, 14], [10, 15], [10, 19], [10, 45]]) {
    const { b, u, e, contact, step } = field();
    e.atkCd = 999;
    step(from - 1);
    contact();
    assert.equal(e.blockedBy, u);
    step(to - from + 1);
    b.retreat(u);
    assert.equal(e.blockedBy, null);
    const next = to < 15 ? 15 : to < 30 ? 30 : 60;
    step(next - to - 1);
    assert.equal(boost(e), 0);
    step();
    assert.equal(boost(e), 30);
    assert.equal(b.errorCount, 0);
  }
});

test('block capacity matters only when it actually holds the musician', () => {
  for (const blockCnt of [0, 3]) {
    const { b, e, step, contact } = field({ blockCnt });
    contact();
    step(15);
    assert.equal(boost(e), blockCnt ? 0 : 30);
    assert.equal(b.errorCount, 0);
  }
});

test('the 21st pulse has fixed-point carry and a new spawn starts from zero', () => {
  const { b, e, step, spawn } = field();
  step(315);
  assert.equal(boost(e), 600);
  step();
  assert.equal(boost(e), 630);
  step(180);
  assert.equal(boost(e), 900);
  b.kill(e);
  const next = spawn();
  step(14);
  assert.equal(boost(next), 0);
  step();
  assert.equal(boost(next), 30);
  assert.equal(b.errorCount, 0);
});

test('the second variant, older season and other fields keep their previous cadence', () => {
  for (const opts of [{ id: key + '_2' }, { round: 14 }, { version: 'act3autochess@V3_1' }, { modeId: 'mode_single_abyss' }]) {
    const { e, step } = field(opts);
    step(315);
    assert.equal(boost(e), 630);
  }
});

test('a wave spawn after the object pass does not consume the first clock step', () => {
  const raw = getVersionData('act3autochess@V3_1_1');
  const modeId = 'mode_multi_abyss', round = 5;
  const slot = { time: 3, routeIndex: 0, count: 1, interval: 0 };
  const data = { ...raw, waves: { regular: { spawns: [slot], usedBy: [{ modeId, round }] } } };
  const b = new Battle({ modeId, round, data, stage: flatStage(), routes: flatRoutes(), waveId: 'regular',
    spawns: [{ ...slot, actionIndex: 0, enemyKey: key }] });
  b.start();
  for (let i = 0; i < 120 && !b.enemies.length; i++) b.step();
  const e = b.enemies[0];
  assert.ok(b._waveAfterObjects && e);
  for (let i = 0; i < 14; i++) b.step();
  assert.equal(boost(e), 0);
  b.step();
  assert.equal(boost(e), 30);
  assert.equal(b.errorCount, 0);
});

function attack({ immune = false } = {}) {
  const h = field();
  const { b, u, e, contact, step } = h;
  if (immune) b.addBuff(u, { key: 'guard', flags: { invulnerable: true } });
  step(30);
  contact();
  assert.equal(boost(e), 60);
  step();
  assert.ok(e.swing);
  return h;
}

test('the musician clears on clip completion, even if no HP was lost', () => {
  for (const immune of [false, true]) {
    const { b, u, e, step } = attack({ immune });
    step(25);
    assert.equal(e.stats.attacks, 1);
    assert.equal(u.hp === u.s.maxHp, immune);
    assert.equal(boost(e), 60);
    step(50);
    assert.equal(boost(e), 60);
    step();
    assert.equal(boost(e), 0);
    b.retreat(u);
    step(12);
    assert.equal(boost(e), 0);
    step();
    assert.equal(boost(e), 30);
    assert.equal(b.errorCount, 0);
  }
});

test('control clears a live cast once but an idle stun or voluntary unblock alone does not', () => {
  for (const offset of [0, 25, 74]) {
    const { b, e, step } = attack();
    step(offset);
    b.applyStatus(e, 'stun', { duration: 1 });
    step();
    assert.equal(boost(e), 0);
    assert.equal(e.stats.attacks, offset < 25 ? 0 : 1);
    assert.equal(b.errorCount, 0);
  }
  const { b, e, u, step } = attack();
  b.retreat(u);
  step();
  assert.equal(boost(e), 60);
  step(24);
  assert.equal(boost(e), 0);
  step(4);
  assert.equal(boost(e), 30);
  b.applyStatus(e, 'stun', { duration: 1 });
  step();
  assert.equal(boost(e), 30);
});

test('a departed musician cannot reset a new spawn or spend stacks through unrelated damage', () => {
  const { b, u, e, spawn, step } = attack();
  b.dealDamage(e, u, { amount: 1, type: 'true', isAttack: false });
  assert.equal(boost(e), 60);
  step(25);
  b.kill(e);
  const next = spawn();
  step(50);
  assert.equal(boost(next), 90);
  assert.equal(b.errorCount, 0);
});
