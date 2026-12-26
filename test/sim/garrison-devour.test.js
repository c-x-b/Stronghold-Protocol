import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { DataSource } from '../../server/sim/simdata.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

const raw = getVersionData('act3autochess@V3_1_1');
after(() => { setGameData(null); resetData(); });
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≈ ${expected}`);

// 调和 grants Pith the active Aegir bond. Give her one victim of known base ATK.
function field({ inherited = 1551, grade = 'a', cultivate, version = raw.config.version.id, ...opts } = {}) {
  setGameData(raw);
  const victim = chessRec({ id: 'victim', stats: { atk: inherited } });
  const data = new DataSource({ ...raw, config: { ...raw.config, version: { id: version } }, chess: { ...raw.chess, victim } });
  const units = [{ uid: 1, chessId: 'chess_char_3_22_' + grade, row: 10, col: 4, dir: 'RIGHT', cultivate }];
  if (inherited) units.push({ uid: 2, chessId: 'victim', row: 10, col: 5, cultivate });
  const h = makeBattle({
    modeId: 'mode_multi_abyss', round: 6, data, units, autoFinish: false,
    bonds: { maniShip: { count: 1, active: 1, layers: 0 }, egirShip: { count: 3, active: 1, layers: 0 } },
    ...opts,
  });
  h.b.start();
  if (inherited && h.unit(1).manualChecks) h.step(24);
  const u = h.unit(1);
  assert.equal(u.def.charId, 'char_616_pithst');
  assert.equal(h.b.errorCount, 0);
  return { ...h, u, devour: u.findBuff('bond:egir:devour') };
}

test('Pith’s normal trait increases her own attack before Aegir adds the victim’s base attack', () => {
  for (const [round, inherited, expected] of [[1, 0, 424.8], [6, 1551, 1975.8], [11, 2769, 3193.8], [13, 1, 425.8]]) {
    const { u, devour, invariants } = field({ round, inherited });
    assert.equal(u.base.atk, 354);
    assert.equal(devour?.mods.atkFinal ?? 0, inherited);
    close(u.s.atk, expected);
    close(u.s.maxHp, 855 * (inherited ? 1.36 : 1.35) * 1.2);
    invariants();
  }
});

test('other attack multipliers still scale devour and the trait still multiplies final HP', () => {
  const { b, u, devour, invariants } = field();
  b.addBuff(u, { key: 'other', mods: { atkFlat: 46, atkPct: 0.5, atkMul: 0.75, hpFinal: 200 } });
  close(u.s.atk, (400 * 1.5 * 1.2 + 1551) * 0.75);
  close(u.s.maxHp, (855 * 1.36 + 200) * 1.2);
  assert.equal(b.removeBuff(u, 'gar:garrison_149_a'), 1);
  close(u.s.atk, (400 * 1.5 + 1551) * 0.75);
  close(u.s.maxHp, 855 * 1.36 + 200);
  assert.equal(b.removeBuff(u, devour), 1);
  close(u.s.atk, 400 * 1.5 * 0.75);
  invariants();
});

test('cultivation writes both bases once and redeploying never compounds the trait', () => {
  const { b, u, unit, step, devour, invariants } = field({ cultivate: 3 });
  assert.deepEqual([u.base.atk, unit(2).base.atk, devour.mods.atkFinal], [389, 1706, 1706]);
  close(u.s.atk, 389 * 1.2 + 1706);
  b.retreat(u);
  assert.ok(b.redeploy(u));
  step();
  assert.equal(u.buffs.filter(bf => bf.key === 'gar:garrison_149_a').length, 1);
  close(u.s.atk, 389 * 1.2 + 1706);
  assert.equal(b.errorCount, 0);
  invariants();
});

test('the elite trait and other rulesets retain the original attack multiplier', () => {
  // Keep the same card and trait when varying only the version gate.
  for (const opts of [{ grade: 'b' }, { round: 14 }, { kind: 'unite' }, { kind: 'boss' },
    { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const { u, devour, invariants } = field(opts);
    assert.equal(devour.mods.atkFinal, 1551);
    close(u.s.atk, opts.grade === 'b' ? (439 + 1551) * 1.4 : (354 + 1551) * 1.2);
    invariants();
  }
});
