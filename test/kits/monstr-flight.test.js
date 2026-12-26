import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', version = 'act3autochess@V3_1_1', skillIndex = 1, active = false, token = true, ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const units = [{ uid: 1, chessId: 'chess_char_5_20_' + grade, skillIndex, potential: 1, row: 10, col: 3 }];
  if (token) units.push({ uid: 2, kind: 'token', tokenId: 'token_10050_monstr_prosts', ownerUid: 1, row: 10, col: 5 });
  for (let i = 0; i < 3; i++) units.push({ uid: 3 + i, chessId: 'chess_char_1_06_a', row: 11, col: 5 + i });
  const h = makeBattle({ data: new DataSource(data), modeId: 'mode_single_18', round: 12, autoFinish: false, units, ...opts });
  const { b, unit, step } = h;
  b.start();
  const u = unit(1), r = unit(2), a = unit(3);
  u.atkCd = 999;
  if (active) {
    assert.ok(u.skill.activate('test', { free: true }));
    step(16);
    assert.ok(u.skill.active);
  }
  const log = [];
  b.on('heal', ({ source, target, amount }) => { if (source === u) log.push([target.uid, amount]); });
  const shoot = t => assert.ok(b.forceAttack(u, [t]));
  const fly = n => { for (let i = 0; i < n; i++) b.projectiles.update(b.dt); };
  return { ...h, u, a, r, shoot, fly, log, shots: b.projectiles.list };
}

test('solo 18 Mon3tr starts the chain only on arrival, including a full free first node', () => {
  for (const active of [false, true]) for (const grade of ['a', 'b']) {
    const { u, r, a, shoot, fly, b, shots, log, invariants } = field({ grade, active });
    r.hp = r.s.maxHp;
    a.hp = 1;
    const atk = u.s.atk, scale = grade === 'a' ? 0.75 : 0.85;
    shoot(active ? a : r);
    assert.equal(u.stats.attacks, 1);
    assert.deepEqual(shots.map(p => [p.speed, p.target.uid]), [[10, 2]]);
    fly(5);
    assert.deepEqual(log, []);
    assert.deepEqual([u.s.aspd, a.s.aspd, a.hp], [100, 100, 1]);
    fly(1);
    assert.deepEqual(log, [[2, atk], [3, atk], [4, atk * scale], [5, atk * scale * scale]]);
    const boost = 20 * (active ? u.skill.bb.talent_scale : 1);
    assert.equal(u.s.aspd, 100 + boost);
    assert.equal(a.s.aspd, 100 + boost);
    assert.equal(a.hp, 1 + atk);
    assert.equal(b.errorCount, 0);
    invariants();
  }
});

test('Mon3tr evaluates the next link and talent at each arrival even when S2 has ended', () => {
  const { u, r, a, b, shoot, fly, log } = field({ active: true });
  shoot(r);
  fly(3);
  shoot(r);
  assert.equal(b.projectiles.list.length, 2);
  u.skill.end('interrupt');
  assert.ok(b.relocate(a, 12, 5));
  fly(3);
  assert.deepEqual(log.map(x => x[0]), [2, 4, 5]);
  assert.equal(u.s.aspd, 120);
  assert.ok(b.relocate(a, 11, 5));
  a.hp = 1;
  fly(3);
  assert.deepEqual(log.map(x => x[0]), [2, 4, 5, 2, 3, 4, 5]);
  assert.equal(b.errorCount, 0);
});

test('a missing, replaced or unhealable first patient cannot start the chain', () => {
  for (const action of ['withdraw', 'replace', 'lock']) {
    const { b, u, a, shoot, fly, log } = field({ token: false });
    a.hp = 1;
    shoot(a);
    if (action === 'lock') b.addBuff(a, { key: 'lock', flags: { healFree: true } });
    else {
      b.retreat(a);
      if (action === 'replace') assert.ok(b.redeploy(a, { free: true }));
    }
    fly(10);
    assert.deepEqual(log, []);
    assert.equal(u.s.aspd, 100);
    assert.equal(b.errorCount, 0);
  }
});

test('only the verified solo S2 loadout replaces immediate chain healing', () => {
  for (const opts of [{ round: 14 }, { version: 'act3autochess@V3_1' }, { modeId: 'mode_single_17' },
    { modeId: 'mode_multi_abyss' }, { skillIndex: 2 }]) {
    const { a, shoot, log, shots } = field({ ...opts, token: false });
    shoot(a);
    assert.deepEqual(log.map(x => x[0]), [3, 4, 5]);
    assert.equal(shots.length, 0);
  }
});
