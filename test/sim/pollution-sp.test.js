import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(resetData);
const soldier = 'enemy_1267_nhpbr', tank = 'enemy_1272_nhtank';

function field({ version = 'act3autochess@V3_1_1', custom, ...opts } = {}) {
  const raw = getVersionData(version);
  const wall = chessRec({ id: 'wall', profession: 'TANK', stats: { blockCnt: 1, atk: 0, def: 0, maxHp: 100000 },
    skill: { spType: 'INCREASE_WHEN_TAKEN_DAMAGE', spCost: 10, initSp: 0, duration: 2, trigger: { rule: 'TAKE_DAMAGE' } } });
  const h = makeBattle({ data: { ...raw, chess: { wall } }, content: 'generic', extraContent: [enemies],
    units: [10, 11].map((row, i) => ({ uid: i + 1, chessId: 'wall', row, col: 7 })),
    flat: { rows: { 11: '##hrrrrhrrfrrrrrrrf##' } }, modeId: 'mode_multi_abyss', round: 8, autoFinish: false, ...opts });
  const { b, unit, step } = h;
  b.start();
  const u = unit(1), high = unit(2), hits = [];
  u.atkCd = high.atkCd = 999;
  step(110);
  const spawn = (key = soldier) => {
    const pos = [10, key.startsWith(tank) ? 9 : 7];
    return h.spawn(key, { pos, route: { start: pos, end: pos, steps: [{ t: 'wait', s: 999 }] },
      ...(custom ? { def: { ...raw.enemies[key] } } : {}) });
  };
  b.on('damaged', c => { if (c.dmg.tags.includes('pollution')) hits.push(c); });
  assert.equal(u.skill.spType, 'hurt');
  assert.equal(u.skill.rule, 'TAKE_DAMAGE');
  return { ...h, u, high, hits, spawn };
}

test('both grades of pools deal low and high tile BUFF damage with no SP, independent of normal shells', () => {
  for (const key of [soldier, soldier + '_2', tank, tank + '_2']) {
    const { b, spawn, u, high, hits, runUntil } = field();
    const e = spawn(key);
    const shell = key.startsWith(tank);
    if (!shell) b.kill(e);
    assert.ok(runUntil(() => hits.length > 0, 4), key);
    assert.equal(hits.length, 2);
    for (const c of hits) {
      const d = c.dmg;
      assert.equal(c.source, e);
      assert.deepEqual([d.type, d.attackType, d.applyWay, d.noSp, d.ignoreSelect, d.canDodge],
        ['true', 'BUFF', 'NONE', true, true, false]);
      assert.deepEqual(d.tags, ['enemyAbility', 'pollution']);
      assert.equal(c.amount, c.target === u ? 50 : 25);
    }
    assert.equal(high.hp, high.s.maxHp - 25);
    assert.equal(high.skill.spTotal, 0);
    assert.equal(u.skill.spTotal, shell ? 1 : 0);
    assert.equal(b.errorCount, 0);
  }
});

test('a pool only checks a ready skill, a direct hit grants the missing point before the check', () => {
  const { b, u, high, spawn, hits, step } = field();
  u.skill.setSpTotal(9);
  high.skill.setSpTotal(10);
  b.kill(spawn());
  step(32);
  assert.equal(hits.length, 2);
  assert.deepEqual([u.skill.spTotal, u.skill.activations], [9, 0]);
  assert.deepEqual([high.skill.spTotal, high.skill.activations], [0, 1]);
  b.dealDamage({ source: null, target: u, type: 'true', amount: 2 });
  assert.deepEqual([u.skill.spTotal, u.skill.activations], [0, 1]);
  assert.equal(b.errorCount, 0);
});

test('a replacement cannot activate on the previous life’s tick and unrelated noSp damage remains silent', () => {
  const { b, u, spawn, step } = field();
  b.kill(spawn());
  b.on('damaged', c => {
    if (c.target !== u || !c.dmg.tags.includes('pollution')) return;
    b.retreat(u);
    assert.ok(b.redeploy(u, { free: true }));
    u.skill.setSpTotal(10);
  });
  step(32);
  assert.deepEqual([u.skill.spTotal, u.skill.activations], [10, 0]);
  b.dealDamage({ source: null, target: u, type: 'true', amount: 1, noSp: true, tags: ['pollution'] });
  assert.deepEqual([u.skill.spTotal, u.skill.activations], [10, 0]);
  assert.equal(b.errorCount, 0);
});

test('silence suppresses the death zone, overlapping zones do not stack, leaving stops the ticks', () => {
  const { b, u, high, spawn, hits, step } = field();
  const e = spawn();
  b.applyStatus(e, 'silence', { duration: 2 });
  b.kill(e);
  step(32);
  assert.equal(hits.length, 0);
  b.kill(spawn());
  b.kill(spawn());
  b.applyStatus(u, 'silence', { duration: 2 });
  u.skill.setSpTotal(10);
  step(32);
  assert.equal(hits.length, 2);
  assert.equal(u.skill.activations, 0);
  assert.ok(b.moveRedeploy(u, 10, 3));
  step(30);
  assert.equal(hits.length, 3);
  assert.equal(hits.at(-1).target, high);
  assert.equal(b.errorCount, 0);
});

test('other versions, modes, later rounds and custom enemy records keep the old damage flags', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_single_18' }, { custom: true }]) {
    const { b, spawn, u, step, hits } = field(opts);
    b.kill(spawn());
    step(32);
    assert.equal(u.skill.spTotal, 1);
    assert.equal(hits[0].dmg.attackType, 'NORMAL');
    assert.ok(!('damageCheckLife' in hits[0].dmg));
    assert.equal(b.errorCount, 0);
  }
});
