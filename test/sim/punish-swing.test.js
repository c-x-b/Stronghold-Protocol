import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(resetData);

const keys = ['enemy_1362_dfat', 'enemy_1362_dfat_2'];
const wall = chessRec({ id: 'wall', profession: 'TANK', skill: null, stats: { maxHp: 1e6, atk: 0, def: 0, blockCnt: 3 } });

function field({ version = 'act3autochess@V3_1_1', key = keys[0], ...opts } = {}) {
  const raw = getVersionData(version);
  const h = makeBattle({
    data: { ...raw, chess: { wall } }, content: 'generic', extraContent: [enemies],
    modeId: 'mode_multi_abyss', round: 9, autoFinish: false, hooks: [],
    units: [[10, 7], [11, 7], [12, 4]].map(([row, col], i) => ({ chessId: 'wall', uid: i + 1, row, col })),
    ...opts,
  });
  const { b } = h;
  b.start();
  const [a, c, d] = [1, 2, 3].map(id => h.unit(id));
  const e = h.spawn(key, { pos: [10, 7], route: { start: [10, 7], end: [10, 2] } });
  b._checkBlock(e);
  assert.equal(e.blockedBy?.id, a.id);
  const hits = [];
  b.on('damaged', ({ source, target, dmg }) => {
    if (source === e) hits.push([b.tickCount, target.uid, dmg.isSkill ? 'skill' : 'normal']);
  });
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, e, a, c, d, hits, check };
}

test('both Punish grades replace the fourth swing with their own event and recovery', () => {
  for (const key of keys) {
    const { b, e, a, c, d, hits, step, eventsOf, check } = field({ key });
    step(363);
    assert.deepEqual(hits, [17, 138, 259].map(t => [t, 1, 'normal']));
    assert.equal(eventsOf('cast').length, 0);
    step();
    assert.deepEqual(eventsOf('cast'), [['cast', e.id, 0, 0, 1.6]]);
    step(17);
    assert.equal(hits.length, 3);
    assert.equal(e.blockedBy, a);
    step();
    assert.deepEqual(hits.slice(3), [[381, 1, 'skill'], [381, 2, 'skill']]);
    assert.equal(a.hp, a.s.maxHp - 4 * e.s.atk);
    assert.equal(c.hp, c.s.maxHp - e.s.atk);
    assert.ok(a.s.flags.stun && c.s.flags.stun && !d.s.flags.stun);
    assert.ok(!e.blockedBy);
    assert.equal(e.stats.attacks, 3);
    assert.equal(e.atkStandUntil, 411 * b.dt);
    step(29);
    assert.equal(e.x, 7);
    step();
    assert.ok(e.x < 7);
    check();
  }
});

test('the locked group survives a retreat and movement but excludes a new arrival', () => {
  const { b, e, a, c, d, hits, step, check } = field();
  step(364);
  b.retreat(a);
  assert.ok(!e.blockedBy);
  assert.ok(b.moveRedeploy(c, 11, 4));
  assert.ok(b.relocate(d, 11, 7));
  step(18);
  assert.deepEqual(hits.slice(3), [[381, 2, 'skill']]);
  assert.ok(c.s.flags.stun && !d.s.flags.stun);
  assert.equal(e.x, 7);
  step(29);
  assert.equal(e.x, 7);
  step();
  assert.ok(e.x < 7);
  check();
});

test('a replaced blocker is not the locked life, and a lethal strike cannot stun a fresh life', () => {
  const { b, a, c, hits, step, check } = field();
  step(381);
  b.retreat(a);
  assert.ok(b.redeploy(a, { free: true }));
  c.hp = 1;
  b.on('death', ({ unit }) => { if (unit === c) b.redeploy(c, { free: true }); });
  step();
  assert.deepEqual(hits.slice(3), [[381, 2, 'skill']]);
  for (const u of [a, c]) {
    assert.equal(u.hp, u.s.maxHp);
    assert.ok(u.alive && !u.s.flags.stun);
  }
  check();
});

test('hard control and death before the event cut the skill with no delayed strike', () => {
  for (const status of ['stun', 'freeze', 'death']) {
    const { b, e, a, c, hits, step, check } = field();
    step(381);
    if (status === 'death') b.kill(e);
    else b.applyStatus(e, status, { duration: 0.2 });
    step(10);
    assert.equal(hits.length, 3);
    assert.ok(!a.s.flags.stun && !c.s.flags.stun);
    check();
  }
});

test('an interrupt on the strike tick takes effect before output, never after', () => {
  for (const before of [true, false]) {
    const { b, e, c, hits, step, check } = field();
    step(381);
    b.on(before ? 'enemyAttackStart' : 'tick', () => b.applyStatus(e, 'stun', { duration: 0.5 }), { once: true });
    step();
    assert.equal(hits.length, before ? 3 : 5);
    assert.equal(!!c.s.flags.stun, !before);
    step();
    assert.equal(e.atkStandUntil, -Infinity);
    check();
  }
});

test('silenced strikes charge, and losing silence during a plain swing cannot convert it', () => {
  const { b, e, hits, step, eventsOf, check } = field();
  b.applyStatus(e, 'silence', { duration: 12.3 });
  step(381);
  assert.equal(e.stats.attacks, 4);
  assert.equal(eventsOf('cast').length, 0);
  assert.deepEqual(hits[3], [380, 1, 'normal']);
  assert.ok(!e.s.flags.silence);
  step(122);
  assert.deepEqual(hits.slice(4), [[502, 1, 'skill'], [502, 2, 'skill']]);
  check();
});

test('a shorter interval scales the Skill clip instead of adding a tick to the attack', () => {
  const { b, e, hits, step, eventsOf, check } = field();
  b.addBuff(e, { key: 'fast', mods: { aspd: 300 } });
  step(90);
  assert.equal(hits.length, 3);
  step();
  assert.deepEqual(eventsOf('cast'), [['cast', e.id, 0, 0, 1]]);
  step(11);
  assert.deepEqual(hits.slice(3), [[101, 1, 'skill'], [101, 2, 'skill']]);
  assert.equal(e.atkStandUntil, 120 * b.dt);
  check();
});

test('a charged enemy without a blocker keeps walking until its next attack turn', () => {
  const { b, e, a, hits, step, eventsOf, check } = field();
  step(363);
  b.retreat(a);
  step(2);
  assert.equal(hits.length, 3);
  assert.equal(eventsOf('cast').length, 0);
  assert.ok(e.x < 7);
  check();
});

test('other versions and non-regular fields still cast at the ordinary attack event', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { version: 'act3autochess@V3_1_2' },
    { round: 14 }, { modeId: 'mode_multi_normal' }, { kind: 'unite' }]) {
    const { hits, step, eventsOf, check } = field(opts);
    step(380);
    assert.equal(eventsOf('cast').length, 0);
    step();
    assert.deepEqual(hits.slice(3), [[380, 1, 'skill'], [380, 2, 'skill']]);
    check();
  }
});
