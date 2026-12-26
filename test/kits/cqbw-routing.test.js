import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function fire({ round = 11, ordinary = false, bond = false } = {}) {
  const id = 'chess_char_4_17_a';
  const raw = getVersionData('act3autochess@V3_1_1');
  // Exercise the bond's NORMAL damage filter with an extra membership in this fixture.
  const data = bond ? { ...raw, chess: { ...raw.chess, [id]: { ...raw.chess[id], bonds: ['siracusaShip'] } } } : raw;
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round, autoFinish: false, hooks: [],
    bonds: bond ? { siracusaShip: { count: 6, active: true, tier: 2, layers: 11 } } : {},
    units: [{ uid: 1, chessId: id, skillIndex: 0, row: 10, col: 3, dir: 'RIGHT' }] });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.atkCd = 999;
  const out = [], procs = [];
  const targets = [6, 6.3].map(col => h.spawn('enemy_1046_agent', {
    pos: [10, col], mods: { speedMul: 0, hpMul: 100, defMul: 0 },
  }));
  if (bond) b.rng = Object.assign(() => 0, b.rng);
  for (const t of targets) b.addBuff(t, { key: 'melee-guard', injury(ev) {
    if (ev.dmg.applyWay === 'MELEE') ev.block();
  } });
  b.on('damageOutput', ({ source, target, dmg }) => {
    if (source !== u) return;
    if (dmg.type === 'phys') out.push(dmg);
    if (dmg.tags.includes('bond:siracusa')) procs.push(target.id);
  });
  b._buildEnemyIndex();
  if (ordinary) assert.ok(b.forceAttack(u, [targets[0]]));
  else assert.ok(u.skill.activate('test', { free: true }));
  assert.ok(h.runUntil(() => out.length > 0, 3));
  assert.equal(b.errorCount, 0);
  return { out, targets, procs };
}

test('Red Heart primary and area use one ranged NORMAL attack through melee guards', () => {
  const { out, targets } = fire();
  assert.equal(out.length, 2);
  assert.ok(out[0].attackId > 0 && out[0].attackId === out[1].attackId);
  for (const dmg of out) {
    assert.ok(dmg.isProjectile && dmg.isSkill && !dmg.isSplash);
    assert.equal(dmg.applyWay, 'RANGED');
    assert.equal(dmg.attackType, 'NORMAL');
  }
  assert.ok(targets.every(t => t.hp < t.s.maxHp));
});

test('the Siracusa NORMAL filter admits both Red Heart victims', () => {
  const { targets, procs } = fire({ bond: true });
  assert.deepEqual(procs, targets.map(t => t.id));
});

test('W ordinary attacks and out-of-scope S1 retain legacy splash classification', () => {
  for (const o of [{ ordinary: true }, { round: 14 }]) {
    const { out, targets } = fire(o);
    assert.deepEqual(out.map(d => d.attackType), ['NORMAL', 'SPLASH']);
    assert.ok(out.every(d => !d.isProjectile && d.applyWay === 'MELEE'));
    assert.ok(targets.every(t => t.hp === t.s.maxHp));
  }
});
