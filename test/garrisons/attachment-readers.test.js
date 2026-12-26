import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

const raw = getVersionData('act3autochess@V3_1_1');
after(() => { setGameData(null); resetData(); });
const bond = (layers, active = true) => ({ count: active ? 3 : 0, active, layers });

function field({ chessId = 'chess_char_5_02_a', bonds = { ursusShip: bond(0), miraShip: bond(0) }, ...opts } = {}) {
  setGameData(raw);
  const h = makeBattle({ data: raw, modeId: 'mode_multi_abyss', round: 9, autoFinish: false,
    units: [{ uid: 1, chessId, row: 10, col: 5 }], bonds, ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  const set = (id, n) => {
    b.getPlayer('p1').bonds[id].layers = n;
    b.emit('bondLayersChanged', { playerId: 'p1', bondId: id });
    h.step(2);
  };
  const redeploy = () => {
    b.retreat(u);
    assert.ok(b.redeploy(u, { free: true }));
  };
  return { ...h, u, set, redeploy };
}

test('each V3.1.1 attrByBond row reads once on attachment and remains independent of live layers', () => {
  const rows = Object.entries(raw.garrisons).filter(([, g]) => g.effectKey === 'act1autochess_gar_eff_attrByBond');
  assert.equal(rows.length, 24);
  for (const [id, g] of rows) {
    const chessId = Object.keys(raw.chess).find(k => raw.chess[k].garrisonIds?.includes(id));
    const first = g.bbStr.bond_id.split(',')[0], divisor = g.bb.divide_num;
    const { u, set, b, redeploy } = field({ chessId, bonds: { [first]: bond(divisor) } });
    const key = 'gar:' + id;
    const held = u.findBuff(key);
    const stat = g.bb.attack_speed ? 'aspd' : 'atkPct';
    const amount = g.bb.attack_speed ?? g.bb.atk;
    assert.equal(held.mods[stat], amount);
    set(first, divisor * 2);
    assert.ok(b.moveRedeploy(u, 11, 5));
    b.releaseBlocked(u);
    assert.equal(u.findBuff(key), held);
    redeploy();
    assert.equal(u.findBuff(key).mods[stat], 2 * amount);
    redeploy();
    assert.equal(u.buffs.filter(x => x.key === key).length, 1);
    set(first, 0);
    assert.equal(u.findBuff(key).mods[stat], 2 * amount);
    redeploy();
    assert.ok(!u.findBuff(key));
    assert.equal(b.errorCount, 0);
  }
});

test('the holder sums active bonds before division and ignores inactive layers', () => {
  for (const active of [false, true]) {
    const { u } = field({ chessId: 'chess_char_4_02_a', bonds: { lethaniaShip: bond(1), arcaneShip: bond(1, active) } });
    assert.deepEqual(u.findBuff('gar:garrison_09_a')?.mods, active ? { atkPct: 0.01, spRecoveryFlat: 0.02 } : undefined);
  }
});

test('a zero attachment stays zero, and a late arrival reads current layers on its own', () => {
  const { b, set, u, redeploy } = field();
  const key = 'gar:garrison_189_a';
  set('ursusShip', 10);
  assert.ok(!u.findBuff(key));
  set('miraShip', 9);
  redeploy();
  assert.deepEqual(u.findBuff(key).mods, { atkPct: 0.01, spRecoveryFlat: 0.1 });
  set('ursusShip', 11);
  const late = b.spawnOperator('p1', u.defId, 11, 5, { uid: 2 });
  assert.deepEqual(late.findBuff(key).mods, { atkPct: 0.02, spRecoveryFlat: 0.2 });
  assert.equal(u.findBuff(key).mods.atkPct, 0.01);
  assert.equal(b.errorCount, 0);
});

test('outside regulation layers still update the reader in place', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_single_18' }]) {
    const { set, u } = field(opts);
    set('ursusShip', 10);
    assert.equal(u.findBuff('gar:garrison_189_a').mods.spRecoveryFlat, 0.1);
  }
});
