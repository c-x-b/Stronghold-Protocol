import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(resetData);

const wall = chessRec({ id: 'wall', profession: 'TANK', skill: null, stats: { maxHp: 1e6, atk: 0, def: 0, blockCnt: 3 } });

function field({ version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const raw = getVersionData(version);
  const h = makeBattle({
    data: { ...raw, chess: { wall } }, content: 'generic', extraContent: [enemies],
    modeId: 'mode_multi_abyss', round: 11, autoFinish: false, hooks: [],
    units: [{ chessId: 'wall', uid: 1, row: 10, col: 7 }], ...opts,
  });
  const { b } = h;
  b.start();
  const a = h.unit(1);
  const e = h.spawn('enemy_1406_chghmr', { pos: [10, 7], route: { start: [10, 7], end: [10, 2] } });
  b._checkBlock(e);
  assert.equal(e.blockedBy?.id, a.id);
  const hits = [];
  b.on('damaged', ({ source, dmg }) => {
    if (source === e) hits.push([b.tickCount, dmg.amount]);
  });
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, e, a, hits, check };
}

test('PowerHit plays Skill on first contact, then uses Attack after five seconds', () => {
  const { b, e, hits, eventsOf, step, check } = field();
  step(58);
  assert.deepEqual(hits, []);
  assert.deepEqual(eventsOf('cast'), [['cast', e.id, 0, 0, 2.767]]);
  step();
  assert.deepEqual(hits, [[58, 2430]]);
  assert.equal(e.atkStandUntil, 83 * b.dt);
  assert.equal(Math.round(e.atkCd * 30), 92);
  step(112);
  assert.equal(hits.length, 1);
  step();
  assert.deepEqual(hits[1], [171, 1350]);
  assert.equal(e.stats.attacks, 2);
  assert.equal(eventsOf('cast').length, 1);
  check();
});

test('the shelter multiplier remains independent of PowerHit', () => {
  const { b, a, hits, step, check } = field();
  b.addBuff(a, { key: 'trap_sheltr_mode_0[effect]', persist: true });
  step(209);
  assert.deepEqual(hits, [[58, 2430 * 2.5], [171, 1350 * 2.5]]);
  check();
});

test('release after the event re-arms PowerHit but does not remove recovery', () => {
  const { b, a, e, hits, eventsOf, step, check } = field();
  step(59);
  b.retreat(a);
  assert.ok(!e.blockedBy);
  step(24);
  assert.equal(e.x, 7);
  step();
  assert.ok(e.x < 7);
  assert.ok(b.redeploy(a, { free: true }));
  step(68);
  assert.equal(e.blockedBy, a);
  assert.equal(eventsOf('cast').length, 2);
  step(57);
  assert.equal(hits.length, 1);
  step();
  assert.deepEqual(hits[1], [209, 2430]);
  check();
});

test('a redeployed blocker is a different life and the next block still has its mark', () => {
  const { b, a, e, hits, step, check } = field();
  step(58);
  b.retreat(a);
  assert.ok(b.redeploy(a, { free: true }));
  b._checkBlock(e);
  assert.equal(e.blockedBy, a);
  step();
  assert.deepEqual(hits, []);
  assert.equal(e.atkStandUntil, 83 * b.dt);
  step(188);
  assert.deepEqual(hits, [[209, 2430]]);
  check();
});

test('silence at start keeps the swing plain even if it expires before Attack', () => {
  const { b, e, hits, step, eventsOf, check } = field();
  b.applyStatus(e, 'silence', { duration: 0.3 });
  step(21);
  assert.deepEqual(hits, [[20, 1350]]);
  assert.equal(eventsOf('cast').length, 0);
  step(189);
  assert.deepEqual(hits[1], [209, 2430]);
  check();
});

test('late silence does not turn a selected PowerHit into an ordinary swing', () => {
  const { b, e, hits, step, check } = field();
  step(58);
  b.applyStatus(e, 'silence', { duration: 1 });
  step();
  assert.deepEqual(hits, [[58, 2430]]);
  check();
});

test('stun or death just before the event or on its tick prevents the strike', () => {
  for (const t of [57, 58]) for (const status of ['stun', 'death']) {
    const { b, e, hits, step, eventsOf, check } = field();
    step(t);
    if (status === 'death') b.kill(e);
    else b.applyStatus(e, status, { duration: 0.3 });
    step(20);
    assert.deepEqual(hits, []);
    if (status === 'stun') {
      step(80); // Control leaves the running interval intact.
      assert.equal(eventsOf('cast').length, 2);
      step(60);
      assert.equal(hits.length, 1);
      assert.equal(hits[0][1], 2430);
    }
    check();
  }
});

test('interruption before the spell event does not spend the mark', () => {
  const { b, e, hits, step, eventsOf, check } = field();
  step(58);
  b.on('enemyAttackStart', () => b.applyStatus(e, 'stun', { duration: 0.3 }), { once: true });
  step();
  assert.deepEqual(hits, []);
  step(151);
  assert.equal(eventsOf('cast').length, 2);
  assert.equal(hits.length, 1);
  assert.equal(hits[0][1], 2430);
  check();
});

test('a faster interval compresses the entire Skill clip', () => {
  const { b, e, hits, step, eventsOf, check } = field();
  b.addBuff(e, { key: 'fast', mods: { aspd: 300 } });
  step(26);
  assert.deepEqual(hits, []);
  assert.deepEqual(eventsOf('cast'), [['cast', e.id, 0, 0, 1.25]]);
  step();
  assert.deepEqual(hits, [[26, 2430]]);
  assert.equal(e.atkStandUntil, 38 * b.dt);
  check();
});

test('other versions and non-regular fields retain the ordinary attack event', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { version: 'act3autochess@V3_1_2' },
    { round: 14 }, { modeId: 'mode_multi_normal' }, { kind: 'unite' }]) {
    const { hits, step, eventsOf, check } = field(opts);
    step(21);
    assert.equal(eventsOf('cast').length, 0);
    assert.deepEqual(hits, [[20, 2430]]);
    check();
  }
});

test('PowerHit adds 80 percentage points to ATK before final additions', () => {
  for (const shelter of [false, true]) {
    const { b, e, a, hits, step, check } = field();
    const base = e.base.atk;
    const factor = shelter ? 2.5 : 1;
    if (shelter) b.addBuff(a, { key: 'trap_sheltr_mode_0[effect]', persist: true });
    step(58);
    b.addBuff(e, { key: 'late', mods: { atkFlat: 50, atkPct: 0.5, atkFinal: 100, atkMul: 1.25 } });
    const plain = ((base + 50) * 1.5 + 100) * 1.25;
    const power = ((base + 50) * 2.3 + 100) * 1.25;
    step();
    assert.equal(hits[0][0], 58);
    assert.ok(Math.abs(hits[0][1] - power * factor) < 1e-8);
    assert.equal(e.s.atk, plain);
    step(150);
    assert.deepEqual(hits[1], [171, plain * factor]);
    check();
  }
});

test('an interrupted PowerHit cannot leak its bonus into a silenced normal attack', () => {
  const { b, e, hits, step, check } = field();
  b.addBuff(e, { key: 'attack', mods: { atkPct: 0.5 } });
  step(58);
  b.applyStatus(e, 'stun', { duration: 0.2 });
  b.applyStatus(e, 'silence', { duration: 4 });
  step(115);
  assert.equal(hits.length, 1);
  assert.equal(hits[0][1], 1350 * 1.5);
  step(205);
  assert.equal(hits.length, 2);
  assert.ok(Math.abs(hits[1][1] - 3105) < 1e-8);
  check();
});

test('other rulesets retain the pre-DEF scale on the full attack', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const { b, e, hits, step, check } = field(opts);
    b.addBuff(e, { key: 'attack', mods: { atkPct: 0.5 } });
    step(21);
    assert.deepEqual(hits, [[20, 1350 * 1.5 * 1.8]]);
    check();
  }
});
