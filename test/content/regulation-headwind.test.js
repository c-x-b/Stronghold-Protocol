import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import * as devices from '../../server/sim/content/devices.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

const raw = getVersionData('act3autochess@V3_1_1');
after(resetData);
const key = 'terrain:airflow';
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, `${a} ≈ ${b}`);

function field({ atk = 100, version = raw.config.version.id, ...opts } = {}) {
  const guard = chessRec({ id: 'guard', stats: { atk }, skill: null });
  const data = new DataSource({ ...raw, chess: { guard }, config: { ...raw.config, version: { id: version } } });
  const h = makeBattle({ data, stageId: 'act3autochess_m05', modeId: 'mode_multi_abyss', round: 8,
    units: [{ uid: 1, chessId: 'guard', dir: 'UP', row: 10, col: 5 }],
    content: 'generic', extraContent: [devices], autoFinish: false, ...opts });
  h.b.start();
  const u = h.unit(1);
  assert.ok(u.deployed);
  assert.equal(h.b.errorCount, 0);
  return { ...h, u };
}

test('headwind scales final ATK, tailwind adds ATK percentage, turning across removes both', () => {
  for (const round of [1, 13]) {
    const { b, u, step, invariants } = field({ round });
    close(u.s.atk, 70);
    b.addBuff(u, { key: 'other', mods: { atkPct: 0.5, atkFinal: 40 } });
    for (const [dir, expected, mods] of [
      ['UP', 133, { atkMul: 0.7 }], ['DOWN', 220, { atkPct: 0.3 }],
      ['UP', 133, { atkMul: 0.7 }], ['LEFT', 190], ['RIGHT', 190], ['DOWN', 220, { atkPct: 0.3 }],
    ]) {
      u.dir = dir;
      step(2);
      close(u.s.atk, expected);
      assert.deepEqual(u.findBuff(key)?.mods, mods);
      assert.equal(u.buffs.filter(bf => bf.key === key).length, mods ? 1 : 0);
    }
    invariants();
  }
});

test('a headwind scales flat, skill and inherited attack together and stacks with independent multipliers', () => {
  const { b, u, invariants } = field({ atk: 1449 });
  b.addBuff(u, { key: 'allies', persist: true, mods: { atkPct: 0.16, atkFinal: 1517 } });
  close(u.s.atk, 2238.488);
  b.addBuff(u, { key: 'flat', mods: { atkFlat: 30 } });
  b.addBuff(u, { key: 'skill', mods: { atkPct: 2 } });
  close(u.s.atk, 4333.448);
  b.addBuff(u, { key: 'other', mods: { atkMul: 0.8 } });
  close(u.s.atk, 4333.448 * 0.8);
  b.removeBuff(u, 'other');
  b.removeBuff(u, 'skill');
  close(u.s.atk, 2262.848);
  b.retreat(u);
  assert.ok(b.redeploy(u));
  close(u.s.atk, 2238.488);
  assert.equal(u.buffs.filter(bf => bf.key === key).length, 1);
  assert.equal(b.errorCount, 0);
  invariants();
});

test('movement and flight clear the wind and re-entry restores exactly one modifier', () => {
  const { b, u, step, invariants } = field();
  b.addBuff(u, { key: 'other', mods: { atkPct: 0.5, atkFinal: 40 } });
  assert.ok(b.moveRedeploy(u, 9, 5));
  assert.equal(u.findBuff(key), null);
  close(u.s.atk, 190);
  assert.ok(b.moveRedeploy(u, 10, 5));
  close(u.s.atk, 133);
  const motion = u.motion;
  u.motion = 'FLY';
  step();
  assert.equal(u.findBuff(key), null);
  close(u.s.atk, 190);
  u.motion = motion;
  step();
  close(u.s.atk, 133);
  assert.deepEqual(u.findBuff(key).mods, { atkMul: 0.7 });
  invariants();
});

test('other releases, boards and battle types retain additive headwind', () => {
  for (const opts of [{ round: 14 }, { kind: 'boss' }, { kind: 'unite' }, { modeId: 'mode_multi_normal' },
    { version: 'act3autochess@V3_1' }]) {
    const { b, u, invariants } = field(opts);
    b.addBuff(u, { key: 'other', mods: { atkPct: 0.5, atkFinal: 40 } });
    assert.deepEqual(u.findBuff(key)?.mods, { atkPct: -0.3 });
    close(u.s.atk, 160);
    invariants();
  }
});

test('enemy movement keeps the separate directional speed modifiers', () => {
  const { spawn, step, invariants } = field();
  const e = spawn('enemy_1251_lysyta', { pos: [11, 9], mods: { speedMul: 0 } });
  for (const [y, moveMul] of [[10.75, 1.5], [11, 0.5]]) {
    e.y = y;
    step();
    assert.deepEqual(e.findBuff(key)?.mods, { moveMul });
  }
  invariants();
});
