import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', skillIndex = 1, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 12, autoFinish: false,
    units: [{ uid: 1, chessId: 'chess_char_5_11_' + grade, skillIndex, potential: 6, row: 10, col: 4 }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.atkCd = 999;
  const foe = key => h.spawn(key, { pos: [10, 5], mods: { speedMul: 0, hpMul: 100 } });
  const shield = () => u.findBuff('talent:vvana:shield');
  const hit = target => b.dealDamage({ source: u, target, amount: 500, type: 'arts' });
  const rolls = [];
  b.rng.chance = p => { rolls.push(p); return true; };
  const effects = [];
  const fx = b.fx.bind(b);
  b.fx = (kind, args) => { if (kind === 'shield' && args.id === u.id) effects.push(kind); fx(kind, args); };
  return { ...h, u, foe, shield, hit, rolls, effects };
}

test('Viviana S2 rolls for both damage outputs at the cap without refreshing a layer or replaying its effect', () => {
  for (const grade of ['a', 'b']) {
    const { u, b, foe, hit, shield, rolls, effects, runUntil } = field({ grade });
    const e = foe('enemy_1387_winshd');
    hit(e);
    const first = shield();
    assert.equal(first.data.n, 1);
    assert.ok(u.skill.activate('test', { free: true }));
    assert.ok(runUntil(() => u.skill.active, 2));
    const counts = [];
    b.on('damageOutput', c => { if (c.source === u) counts.push(rolls.length); }, { priority: 51 });
    const before = rolls.length;
    b.forceAttack(u, [e]);
    assert.deepEqual(counts, [before + 1, before + 2]); // one Attack_Twice pick, then a roll on each output
    assert.deepEqual(rolls.slice(before), [0.2, 0.2, 0.2]);
    assert.equal(shield(), first);
    assert.equal(shield().data.n, 1);
    assert.equal(effects.length, 1);
    b.dealDamage({ source: e, target: u, amount: 1000, type: 'phys', applyWay: 'MELEE' });
    assert.equal(shield(), null);
    hit(e);
    assert.equal(shield().data.n, 1);
    assert.equal(effects.length, 2);
    assert.equal(b.errorCount, 0);
  }
});

test('Viviana ignores normal soldiers, element buildup and hits cancelled before output', () => {
  const { b, u, foe, hit, shield, rolls } = field();
  hit(foe('enemy_1381_winman'));
  hit(foe('enemy_1381_winman_2'));
  const e = foe('enemy_1387_winshd');
  b.dealElementDamage({ source: u, target: e, element: 'burn', amount: 10 });
  for (const event of ['hit', 'damageCalculate', 'damageCalculateTarget']) {
    b.on(event, c => { c.dmg.cancel = true; }, { once: true, priority: -1 });
    hit(e);
  }
  assert.deepEqual(rolls, []);
  assert.equal(shield(), null);
  assert.equal(b.errorCount, 0);
});

test('Viviana rolls before the enemy dodge, also for a boss', () => {
  const { b, foe, hit, shield, rolls } = field();
  const e = foe('enemy_1050_lslime');
  b.addBuff(e, { key: 'dodge', mods: { dodgeArts: 1 } });
  const atDodge = [];
  b.on('dodge', () => atDodge.push(shield()?.data.n));
  assert.equal(hit(e), 0);
  assert.deepEqual(rolls, [0.2]);
  assert.deepEqual(atDodge, [1]);
  assert.equal(shield().data.n, 1);
});

test('other Viviana skills, rules and versions retain the early capped check', () => {
  for (const opts of [{ skillIndex: 0 }, { skillIndex: 2 }, { round: 14 }, { modeId: 'mode_multi_normal' },
    { version: 'act3autochess@V3_1' }]) {
    const { b, foe, hit, rolls } = field(opts);
    const e = foe('enemy_1045_hammer_2');
    b.on('damageCalculate', c => { c.dmg.cancel = true; }, { once: true });
    hit(e);
    hit(e);
    assert.deepEqual(rolls, [0.2]);
  }
});
