import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', potential = 4, pair = false, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const units = [{ uid: 1, chessId: 'chess_char_5_18_' + grade, skillIndex: 1, potential, row: 10, col: 4, dir: 'RIGHT' }];
  if (pair) units.push({ ...units[0], uid: 2, potential: 5, col: 3 });
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 11, autoFinish: false, hooks: [], units, ...opts });
  h.b.start();
  for (const { uid } of units) {
    h.unit(uid).skill.opReadyAt = Infinity;
    h.unit(uid).atkCd = 9999;
  }
  const e = h.spawn('enemy_test', { pos: [10, 5], def: enemyRec({ hp: 20000, speed: 0, atk: 0 }) });
  return { ...h, u: h.unit(1), e };
}

function weak(e, pct) {
  assert.equal(Math.round(100 * (e.findBuff('fragile')?.data.value ?? 0)), pct);
}

test('Halo S2 selection grants immediate Fragile, then upgrades on effective update 210 with a cap', () => {
  for (const grade of ['a', 'b']) for (const potential of [4, 5]) {
    const { e, step, b } = field({ grade, potential });
    const base = potential === 5 ? 12 : 10;
    weak(e, base);
    step(209);
    weak(e, base);
    step();
    weak(e, base + 4);
    step(210);
    weak(e, base + 4);
    assert.equal(b.errorCount, 0);
  }
});

test('a short absence between checks preserves age, but a failed check drops Fragile and age', () => {
  const { e, step } = field();
  step(207);
  e.x = 10;
  step(2);
  weak(e, 10);
  e.x = 5;
  step();
  weak(e, 14);
  e.x = 10;
  step(2);
  weak(e, 14);
  step();
  weak(e, 0);
  e.x = 5;
  step();
  weak(e, 10);
});

test('distinct sources check independently, leaving the weaker provider and external Fragile intact', () => {
  const { b, e, step } = field({ pair: true });
  weak(e, 12);
  e.x = 6;
  step(2);
  weak(e, 12);
  step();
  weak(e, 10);
  b.applyStatus(e, 'fragile', { duration: 1, value: 0.3 });
  step(27);
  weak(e, 30);
  step(4);
  weak(e, 10);
});

test('rebirth clears the victim clock and a departed source ends on its next check', () => {
  const { b, u, step, spawn } = field();
  const husk = spawn('enemy_1292_duskld', { pos: [10, 5], mods: { hpMul: 100, speedMul: 0 } });
  step(210);
  weak(husk, 14);
  b.kill(husk);
  weak(husk, 0);
  step(32);
  assert.equal(husk.form, 'husk');
  weak(husk, 0);
  b.applyStatus(husk, 'reveal', { duration: 1 });
  step();
  weak(husk, 10);
  b.kill(u);
  step(3);
  weak(husk, 0);
});

test('other modes and overtime retain the old pulse', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) weak(field(opts).e, 0);
});

test('a redeployed provider does not inherit its prior upgrade clock', () => {
  const { b, e, u, step } = field();
  step(208);
  b.retreat(u);
  assert.ok(b.redeploy(u));
  step(3);
  weak(e, 10);
});

test('the 0.1 s check preserves its fixed-step residual past three hundred updates', () => {
  const { e, step } = field();
  step(309);
  e.x = 10;
  step(3);
  weak(e, 14);
  step();
  weak(e, 0);
});
