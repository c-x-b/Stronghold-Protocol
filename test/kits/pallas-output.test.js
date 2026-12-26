import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec, chessRec } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', potential = 4, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const raw = getVersionData(version);
  const data = { ...raw, chess: { ...raw.chess, ally: chessRec({ id: 'ally' }) } };
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 12, autoFinish: false, hooks: [],
    units: [
      { uid: 1, chessId: 'chess_char_6_20_' + grade, skillIndex: 0, potential, row: 10, col: 4, dir: 'RIGHT' },
      { uid: 2, chessId: 'ally', row: 10, col: 5 },
      { uid: 3, chessId: 'ally', row: 10, col: 3 },
    ], ...opts });
  const { b, unit } = h;
  b.start();
  const u = unit(1), front = unit(2), back = unit(3);
  for (const a of [u, front, back]) { a.hp = 100; a.atkCd = 999; }
  const spawn = () => h.spawn('enemy_test', { pos: [10, 6], def: enemyRec({ hp: 20000, speed: 0, atk: 0 }) });
  const e = spawn();
  const hit = overrides => b.dealDamage({ source: u, target: e, type: 'true', amount: 1, ...overrides });
  const hp = () => [u.hp, front.hp, back.hp];
  return { ...h, u, front, back, e, hit, hp, spawn };
}

test('Pallas heals on each output before target injury, including a shielded skill', () => {
  for (const grade of ['a', 'b']) for (const [potential, amount] of [[4, 40], [5, 45]]) {
    const { b, e, hp, hit } = field({ grade, potential });
    const seen = [];
    b.on('damageBeforeApply', () => seen.push(hp()));
    b.addBuff(e, { key: 'guard', shieldHits: 1 });
    assert.equal(hit({ isSkill: true }), 0);
    hit({ isAttack: true });
    assert.deepEqual(seen, [1, 2].map(n => [100 + amount * n, 100 + amount * n, 100]));
    assert.deepEqual(hp(), seen[1]);
    assert.equal(b.errorCount, 0);
  }
});

test('HEAL selection filters healFree, including herself, and respects a teammate’s noHeal', () => {
  const { b, u, front, hit, hp } = field();
  for (const a of [u, front]) b.addBuff(a, { key: 'ban', flags: { healFree: true } });
  const selected = [];
  const heal = b.heal.bind(b);
  b.heal = (source, target, ...args) => { selected.push(target.uid); return heal(source, target, ...args); };
  hit();
  assert.deepEqual(selected, []);
  for (const a of [u, front]) {
    b.removeBuff(a, 'ban');
    b.addBuff(a, { key: 'selfOnly', flags: { noHeal: true } });
  }
  hit();
  assert.deepEqual(hp(), [140, 100, 100]);
  assert.equal(b.errorCount, 0);
});

test('range follows current facing and deployment; cancelled, devour and credit-only damage do not heal', () => {
  const { b, u, e, front, back, hit, hp } = field();
  b.on('hit', c => { if (c.dmg.amount === 123) c.dmg.cancel = true; });
  hit({ amount: 123 });
  b.dealHPLose({ source: u, target: e, amount: 1, tags: ['bond:egir:devour'] });
  hit({ source: null, credit: u });
  hit({ source: front });
  b.dealElementDamage({ source: u, target: e, element: 'anger', amount: 1 });
  assert.deepEqual(hp(), [100, 100, 100]);
  u.dir = 'LEFT';
  hit();
  assert.deepEqual(hp(), [140, 100, 140]);
  b.retreat(back);
  hit();
  assert.equal(u.hp, 180);
  b.retreat(u);
  hit();
  assert.equal(front.hp, 100);
  assert.equal(b.errorCount, 0);
});

test('outside regulation the old post-damage heal still ignores healFree', () => {
  for (const opts of [{ modeId: 'mode_multi_normal' }, { round: 14 }, { version: 'act3autochess@V3_1' }]) {
    const { b, u, hit } = field(opts);
    b.addBuff(u, { key: 'ban', flags: { healFree: true } });
    const before = [];
    b.on('damageBeforeApply', () => before.push(u.hp));
    hit();
    assert.deepEqual(before, [100]);
    assert.equal(u.hp, 140);
  }
});

function combo(opts, scale = 1) {
  const h = field(opts);
  const { b, u } = h;
  u.atkCd = 0;
  u.base.bat = (40 / 30) * scale;
  u.base.aspd = 100;
  u.markDirty();
  assert.ok(Math.abs(u.s.intervalExact - 40 / 30 * scale) < 1e-6);
  u.skill.setSpTotal(u.skill.spCost);
  assert.ok(u.skill.activate('test'));
  const hits = [], attacks = [];
  b.on('attack', ({ attacker }) => { if (attacker === u) attacks.push(b.tickCount); });
  b.on('damageApplying', ({ source, target, dmg }) => {
    if (source === u) hits.push([b.tickCount, target.id, dmg.attackId, u.hp]);
  });
  assert.ok(h.runUntil(() => hits.length > 0, 1));
  return { ...h, hits, attacks };
}

test('Pallas S1 waits 0.1 times the initial animation scale, keeping one attack and SP spend', () => {
  for (const grade of ['a', 'b']) for (const [scale, gap] of [[1, 3], [0.5, 2]]) {
    const { b, e, u, hits, attacks, step } = combo({ grade }, scale);
    assert.equal(hits.length, 1);
    const [[first, id, attackId]] = hits;
    assert.equal(id, e.id);
    assert.ok(attackId > 0);
    b.addBuff(u, { key: 'speed', mods: { aspd: 100 } });
    step(gap - 1);
    assert.equal(hits.length, 1);
    step();
    assert.deepEqual(hits, [[first, id, attackId, 140], [first + gap, id, attackId, 180]]);
    assert.deepEqual(attacks, [first]);
    assert.deepEqual([u.stats.attacks, u.skill.activations, u.skill.spTotal], [1, 1, 0]);
    assert.equal(b.errorCount, 0);
  }
});

test('the second strike retains the lock across unblock but never changes lives or targets', () => {
  for (const reason of ['death', 'generation', 'stun', 'retreat', 'unblock']) {
    const { b, u, e, hits, step, spawn } = combo();
    spawn();
    step(2);
    if (reason === 'death') b.kill(e);
    if (reason === 'generation') e.deploySeq++;
    if (reason === 'stun') b.applyStatus(u, 'stun', { duration: 1 });
    if (reason === 'retreat') { b.retreat(u); assert.ok(b.redeploy(u)); }
    if (reason === 'unblock') {
      e.x = u.x;
      assert.ok(b._checkBlock(e));
      b.releaseBlocked(u);
      e.x = 12;
    }
    step();
    assert.deepEqual(hits.map(x => x[1]), reason === 'unblock' ? [e.id, e.id] : [e.id]);
    assert.equal(b.errorCount, 0);
  }
});

test('legacy S1 still strikes twice in the same step', () => {
  const { hits } = combo({ round: 14 });
  assert.equal(hits.length, 2);
  assert.equal(hits[0][0], hits[1][0]);
});
