import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { resetData } from '../../server/data.js';
import { setGameData, bondLayers } from '../../server/sim/content/support/index.js';
import { readers, close } from '../helpers/bondReaders.js';

after(() => { setGameData(null); resetData(); });

function field({ count = 3, layers = 10, ...opts } = {}) {
  const players = [{ playerId: 'p1', seat: 0, side: 'L',
    units: [1, 2].map(uid => ({ uid, chessId: 'member', row: 10, col: 3 + uid })),
    bonds: { ursusShip: { count, active: true, tier: count >= 6 ? 2 : 1, layers } } }];
  const h = readers('ursusShip', { players, ...opts });
  const spawn = (x = 9) => h.spawn('enemy_1046_agent', { pos: [10, x], mods: { speedMul: 0, hpMul: 100 } });
  h.a.atkCd = h.v.atkCd = 999;
  return { ...h, spawn };
}

test('Ursus kills change layers immediately but ATK and HP sample on each member’s clock', () => {
  const { b, a, v, renew, step, spawn } = field();
  close(a.s.atk, 1425);
  close(a.s.maxHp, 1130);
  renew(a);
  close(a.s.atk, 1000);
  step(3);
  renew(v);
  step(5);
  v.hp = v.s.maxHp / 2;
  b.kill(spawn(), a);
  assert.equal(bondLayers(b, 'p1', 'ursusShip'), 12);
  close(a.s.atk, 1425);
  step();
  close(a.s.atk, 1440);
  close(a.s.maxHp, 1136);
  close(a.hp, 1136);
  close(v.s.atk, 1425);
  close(v.hp, 565);
  b.kill(spawn(), a);
  assert.equal(bondLayers(b, 'p1', 'ursusShip'), 14);
  step(3);
  close(a.s.atk, 1440);
  close(v.s.atk, 1455);
  close(v.s.maxHp, 1142);
  close(v.hp, 571);
  assert.equal(b.errorCount, 0);
});

test('a move keeps the personal phase, expiry is reconciled even on unchanged layers, and death ends it', () => {
  const { b, a, renew, step, add } = field();
  renew(a);
  step(8);
  assert.ok(b.moveRedeploy(a, 11, 4));
  b.removeBuff(a, 'bond:ursus');
  step();
  close(a.s.atk, 1425);
  b.kill(a);
  add(2);
  step(10);
  assert.equal(a.findBuff('bond:ursus'), null);
  assert.ok(b.redeploy(a, { free: true }));
  step();
  close(a.s.atk, 1440);
  assert.equal(a.buffs.filter(x => x.key === 'bond:ursus').length, 1);
  assert.equal(b.errorCount, 0);
});

test('other boards retain the shared layer refresh', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_single_18' }]) {
    const { a, v, add, step } = field(opts);
    add(2);
    step(2);
    close(a.s.atk, 1440);
    close(v.s.atk, 1440);
  }
});

function blockField(count = 6) {
  const h = field({ count });
  const { b, a, spawn } = h;
  const hits = [], calculated = [];
  b.on('damageCalculate', c => { if (c.source === a) calculated.push(c); });
  b.on('damageCalculateTarget', c => { if (c.source === a) hits.push(c); });
  const block = () => {
    const e = spawn(4);
    e.atkCd = 999;
    b._checkBlock(e);
    assert.equal(e.blockedBy, a);
    return e;
  };
  return { ...h, block, hits, calculated };
}

test('six Ursus members give an owner a one-second beat, including time spent preparing', () => {
  const { a, b, step, hits, calculated, block, add } = blockField();
  // 73 updates in preparation. The first fight beat is at update 90.
  step(16);
  const e = block();
  add(2);
  assert.equal(hits.length, 0);
  step();
  assert.equal(hits.length, 1);
  assert.equal(hits[0].target, e);
  assert.deepEqual([hits[0].dmg.type, hits[0].dmg.attackType, hits[0].dmg.applyWay], ['arts', 'BUFF', 'ALL']);
  close(hits[0].dmg.amount, 0.53 * a.s.atk);
  assert.equal(calculated.length, 0);
  assert.equal(b.errorCount, 0);
});

test('blockers are sampled at the beat, release and redeployment discard stale targets', () => {
  const { b, a, step, renew, hits, block } = blockField();
  renew(a);
  a.atkCd = 999;
  step(29);
  const e = block();
  b._unblock(e);
  e.x = 9;
  step();
  assert.equal(hits.length, 0);
  b.addBuff(a, { key: 'capacity', mods: { blockCnt: 2 } });
  const one = block(), two = block();
  step(29);
  assert.equal(hits.length, 0);
  step();
  assert.deepEqual(hits.map(c => c.target.id), [one.id, two.id]);
  step(29);
  renew(a);
  a.atkCd = 999;
  two.x = 9;
  b._checkBlock(one);
  step(29);
  assert.equal(hits.length, 2);
  step();
  assert.equal(hits.length, 3);
  assert.equal(b.errorCount, 0);
});

test('the three-to-five member tier has no block damage', () => {
  for (const n of [3, 4, 5]) {
    const { block, hits, step } = blockField(n);
    block();
    step(61);
    assert.equal(hits.length, 0);
  }
});

function bleedField() {
  const h = field({ count: 6, layers: 100 });
  const { b, a, spawn } = h;
  a.base.def = 400;
  a.markDirty();
  const source = spawn(), losses = [];
  b.on('damaged', c => { if (c.dmg.tags.includes('bond:ursus') && c.target === a) losses.push(c); });
  const hit = (opts = {}) => b.dealDamage({ source, target: a, amount: 1000, type: 'phys', ...opts });
  return { ...h, source, hit, losses };
}

test('each bleed pays exactly the post-defense reduction over ten independent HP losses', () => {
  const { b, a, hit, losses, step } = bleedField();
  const hp = a.hp;
  let applications = 0;
  b.on('damageApplying', c => { if (c.target === a) applications++; });
  close(hit(), 480);
  close(a.hp, hp - 480);
  step(304);
  assert.equal(applications, 1);
  assert.equal(losses.length, 10);
  for (const c of losses) {
    close(c.amount, 12);
    assert.ok(c.dmg.noSp && c.dmg.tags.includes('hpLoss'));
  }
  close(a.hp, hp - 600);
  assert.equal(b.errorCount, 0);
});

test('stacked bleeds stop independently when their source or holder leaves', () => {
  const { b, a, source, spawn, hit, losses, step, renew } = bleedField();
  const other = spawn(8);
  for (const e of [source, source, other]) close(hit({ source: e, type: 'arts', amount: 100 }), 80);
  step(2);
  assert.deepEqual(losses.map(c => c.source.id), [source.id, source.id, other.id]);
  b.kill(source);
  step(31);
  assert.equal(losses.length, 4);
  assert.equal(losses.at(-1).source, other);
  close(losses.at(-1).amount, 2);
  renew(a);
  step(31);
  assert.equal(losses.length, 4);
  assert.equal(b.errorCount, 0);
});

test('no conversion for a missing or dead source, pure damage, or an already cancelled modifier', () => {
  for (const mode of ['missing', 'dead', 'pure', 'cancel']) {
    const { b, source, hit, losses, step } = bleedField();
    if (mode === 'dead') b.kill(source);
    if (mode === 'cancel') b.on('damageApplying', c => { c.dmg.cancel = true; });
    close(hit({ source: mode === 'missing' ? null : source, type: mode === 'pure' ? 'true' : 'phys' }),
      mode === 'cancel' ? 0 : mode === 'pure' ? 1000 : 600);
    step(35);
    assert.equal(losses.length, 0, mode);
    assert.equal(b.errorCount, 0);
  }
});

test('two direct arts hits charge a hurt-recovery skill twice, their bleeds never charge it', () => {
  const players = [{ playerId: 'p1', seat: 0, side: 'L', units: [{ uid: 1, chessId: 'chess_char_1_01_a', skillIndex: 0, row: 10, col: 4 }],
    bonds: { ursusShip: { count: 6, active: true, tier: 2, layers: 100 } } }];
  const { b, a, spawn, step } = readers('ursusShip', { players });
  const source = spawn('enemy_1046_agent', { pos: [10, 10], mods: { speedMul: 0 } });
  assert.equal(a.skill.spType, 'hurt');
  const sp = a.skill.sp;
  for (let i = 0; i < 2; i++) b.dealDamage({ source, target: a, amount: 100, type: 'arts' });
  close(a.skill.sp, sp + 2);
  const hp = a.hp;
  step(3);
  assert.ok(a.hp < hp);
  close(a.skill.sp, sp + 2);
  assert.equal(b.errorCount, 0);
});
