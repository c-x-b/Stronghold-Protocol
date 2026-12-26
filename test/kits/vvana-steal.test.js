import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ version = 'act3autochess@V3_1_1', grade = 'b', twice = true, ...opts } = {}) {
  const d = getVersionData(version);
  setGameData(d);
  const h = makeBattle({ data: new DataSource(d), modeId: 'mode_multi_abyss', round: 9, autoFinish: false,
    units: [{ uid: 1, chessId: 'chess_char_5_11_' + grade, skillIndex: 1, row: 10, col: 4, dir: 'RIGHT' }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.atkCd = 999;
  assert.ok(u.skill.activate('test', { free: true }));
  assert.ok(h.runUntil(() => u.skill.active, 2));
  const rolls = [];
  const pick = b.rng.chance.bind(b.rng);
  b.rng.chance = p => {
    if (p !== 0.2) return pick(p);
    rolls.push(p);
    return twice;
  };
  const foe = () => h.spawn('enemy_1251_lysyta', { pos: [10, 5], mods: { speedMul: 0, hpMul: 300 } });
  return { ...h, u, rolls, foe };
}

test('Attack_Twice takes ASPD before each injury, including either lethal hit, and retains the loot', () => {
  for (const grade of ['a', 'b']) for (const lethal of [1, 2, 0]) {
    const { b, u, foe, rolls, step } = field({ grade });
    const e = foe(), value = grade === 'a' ? 25 : 30;
    const before = [], applying = [];
    b.on('damageOutput', c => {
      if (c.source !== u || !c.dmg.isAttack) return;
      before.push([u.s.aspd, c.amount]);
      if (before.length === lethal) e.hp = 1;
    });
    b.on('damageApplying', c => {
      if (c.source === u && c.dmg.isAttack) applying.push([u.s.aspd, e.s.aspd, c.amount]);
    });
    b.forceAttack(u, [e]);
    assert.deepEqual(rolls, [0.2]);
    assert.equal(applying.length, lethal || 2);
    assert.equal(before[0][0], 100);
    applying.forEach((s, i) => assert.deepEqual(s, [100 + value, 100 - value, before[i][1]]));
    assert.equal(e.alive, !lethal);
    if (lethal) assert.ok(!e.findBuff('skill:vvana:stolen'));
    step(30);
    assert.equal(u.s.aspd, 100 + value);
    u.skill.end('test');
    assert.equal(u.s.aspd, 100);
    assert.ok(!e.findBuff('skill:vvana:stolen'));
    assert.equal(b.errorCount, 0);
  }
});

test('one roll per attack, one cap across enemies, and no spill into added damage', () => {
  const { b, u, foe, rolls } = field();
  const first = foe(), second = foe(), added = foe();
  b.on('damageOutput', ({ dmg }) => {
    if (!dmg.isAttack) return;
    b.dealDamage({ source: u, target: added, type: 'true', amount: 10, origin: dmg, attackType: 'ADDITION', tags: dmg.tags });
  });
  b.forceAttack(u, [first, second]);
  assert.deepEqual(rolls, [0.2]);
  assert.deepEqual([u, first, second, added].map(a => a.s.aspd), [130, 70, 70, 100]);
  b.retreat(u);
  assert.deepEqual([u, first, second].map(a => a.s.aspd), [100, 100, 100]);
  assert.equal(b.errorCount, 0);
});

test('single attacks, cancelled damage and an interrupted source never steal', () => {
  for (const mode of ['single', 'cancel', 'end']) {
    const { b, u, foe } = field({ twice: mode !== 'single' });
    const e = foe();
    b.on('damageOutput', ({ dmg }) => {
      if (mode === 'end') u.skill.end('interrupt');
      if (mode === 'cancel') dmg.cancel = true;
    });
    b.forceAttack(u, [e]);
    assert.deepEqual([u.s.aspd, e.s.aspd], [100, 100]);
    assert.equal(b.errorCount, 0);
  }
});

test('older and non-regulation Viviana retain post-hit timing', () => {
  for (const opts of [{ round: 14 }, { version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }]) {
    const { b, u, foe } = field(opts);
    const e = foe();
    e.hp = 1;
    b.forceAttack(u, [e]);
    assert.equal(u.s.aspd, 100);
    const live = foe();
    b.forceAttack(u, [live]);
    assert.equal(u.s.aspd, 130);
  }
});
