import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { bondLayers, gainLayers, setGameData } from '../../server/sim/content/support/index.js';
import { watchBond } from '../../server/sim/content/bonds/periodic.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

const raw = getVersionData('act3autochess@V3_1_1');
after(() => { setGameData(null); resetData(); });
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, actual + ' vs ' + expected);
const member = chessRec({ id: 'member', skill: null, bonds: ['egirShip'], stats: { maxHp: 3853, def: 261 } });
const gain = (b, n) => gainLayers(b, { playerId: 'p1', bonds: 'egirShip', n, reason: 'garrison' });

function field({ layers = 110, skadi, sources = [], marks = 2, setup, version = raw.config.version.id, ...opts } = {}) {
  const data = { ...raw, config: { ...raw.config, version: { id: version } }, chess: { member, chess_char_3_11_b: skadi ?? raw.chess.chess_char_3_11_b } };
  setGameData(data);
  const units = [
    { uid: 1, chessId: skadi ? 'chess_char_3_11_b' : 'member', row: 10, col: 5, dir: 'UP' },
    { uid: 2, chessId: 'member', row: 10, col: 4, dir: 'RIGHT' },
    { uid: 3, chessId: 'member', row: 10, col: 6, dir: 'LEFT' },
  ].slice(0, 1 + marks);
  const h = makeBattle({
    data, units, modeId: 'mode_multi_abyss', round: 13, autoFinish: false,
    bonds: { egirShip: { count: 3, active: true, layers } }, ...opts,
    setup(b) {
      b.on('deploy', ({ unit, initial }) => {
        if (!initial || unit.uid !== 3) return;
        for (const n of sources) gain(b, n);
      });
      if (setup) setup(b);
    },
  });
  h.b.start();
  if (marks && h.unit(1).manualChecks && !opts.players) h.step(16);
  assert.equal(h.b.errorCount, 0);
  return { ...h, u: h.unit(1) };
}

test('two marks see the last deployment gains, down to the unrounded lethal boundary', () => {
  const rec = raw.chess.chess_char_3_11_b;
  const skadi = { ...rec, stats: { ...rec.stats, def: 261 }, garrisonIds: [] };
  for (const [layers, sources] of [[110, []], [111, []], [110, [2]], [110, [8]], [110, [2, 8]]]) {
    const { u, b, invariants } = field({ skadi, layers, sources });
    const n = layers + sources.reduce((a, v) => a + v, 0);
    const hp = 3853 * (1.35 + 0.01 * n);
    assert.equal(u.mem.tideUsed, n === 110);
    assert.equal(u.s.aspd, n === 110 ? 130 : 100);
    close(u.s.maxHp, n === 110 ? hp * 0.4 : hp);
    close(u.hp, n === 110 ? hp * 0.4 : hp - 9478);
    assert.equal(bondLayers(b, 'p1', 'egirShip'), n + 3);
    invariants();
  }
  const { u } = field({ skadi: rec });
  assert.equal(u.mem.tideUsed, false);
  close(u.s.maxHp, 3853 * 2.53); // actual garrison grants eight layers
});

test('devouring adds layers after the last preparation read; the next personal pulse preserves HP ratio', () => {
  const { b, u, step } = field({ marks: 1 });
  close(u.hp, 4700.85);
  assert.equal(bondLayers(b, 'p1', 'egirShip'), 111);
  const n = 9 - (u._openingBlock.updates + 16) % 9;
  step(n - 1);
  close(u.s.maxHp, 9439.85);
  step();
  close(u.s.maxHp, 3853 * 2.46);
  close(u.hp, 4700.85 * 2.46 / 2.45);
});

test('a preparation injury is scaled proportionally, never healed to full by the first read', () => {
  const { u } = field({ marks: 0, setup(b) {
    b.on('deploy', ({ unit }) => { unit.hp = unit.s.maxHp / 2; });
  } });
  close(u.s.maxHp, 9439.85);
  close(u.hp, 9439.85 / 2);
});

test('leaving after the first mark cancels the second mark and a fresh life reads current layers once', () => {
  let marks = 0;
  const { b, u, step } = field({ setup(b) {
    b.on('damaged', ({ target }) => {
      if (target.uid !== 1) return;
      marks++;
      b.retreat(target);
    });
  } });
  assert.equal(marks, 1);
  assert.equal(u.deployed, false);
  assert.ok(b.redeploy(u, { free: true }));
  close(u.s.maxHp, 3853);
  step();
  close(u.s.maxHp, 3853 * 2.46);
  assert.equal(u.buffs.filter(bf => bf.key === 'bond:egir').length, 1);
});

test('personal timers continue from preparation with distinct first waits and retain residual time', () => {
  const calls = [[], [], [], []];
  let index = 0;
  const { u, step } = field({ marks: 0, setup(b) {
    b.on('deploy', ({ unit }) => {
      watchBond(b, unit, 1 / 30, () => index++);
      for (const [i, [period, wait]] of [[0.3, 0], [1, 0], [0.3, 0.3], [0.5, 2]].entries()) {
        watchBond(b, unit, period, (_, prep) => calls[i].push([index, prep]), wait);
      }
    });
  } });
  const prep = u._openingBlock.updates;
  assert.equal(index, prep);
  step(125 - prep);
  assert.equal(index, 125);
  for (const [i, [first, period]] of [[0, 9], [0, 30], [9, 9], [60, 15]].entries()) {
    const expected = first === 0 ? [[1, true]] : [];
    for (let t = first || period; t <= 125; t += period) expected.push([t, t <= prep]);
    assert.deepEqual(calls[i], expected);
  }
});

test('inactive bonds and other rulesets never opt into the Aegir timer', () => {
  const inactive = field({ bonds: {}, marks: 0 });
  assert.equal(inactive.u._bondPolls, undefined);
  close(inactive.u.s.maxHp, 3853);
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_multi_normal' }]) {
    const { u } = field({ ...opts, sources: [2, 8] });
    assert.equal(u._bondPolls, undefined);
    assert.equal(u.alive, false);
  }
});

test('a replacement effect keeps its own legacy HP handling', () => {
  const { u } = field({ players: [{
    playerId: 'p1', seat: 0, side: 'L', colOffset: 0,
    units: [{ uid: 1, chessId: 'member', row: 10, col: 5 }],
    bonds: { egirShip: { count: 3, active: true, layers: 110 } },
    bondEffectOverrides: { bondeffect_egir: 'bondeffect_egir_2' },
  }] });
  assert.equal(u._bondPolls, undefined);
  assert.ok(u.findBuff('bond:egir')?.persist);
});

test('a redeployment inside the first callback discards stale callbacks before the new life starts', () => {
  const { b, u, step } = field({ marks: 0 });
  let stale = 0;
  watchBond(b, u, 0.3, () => {
    b.retreat(u);
    b.redeploy(u, { free: true });
  });
  watchBond(b, u, 0.3, () => stale++);
  step();
  close(u.s.maxHp, 3853);
  step();
  close(u.s.maxHp, 9439.85);
  assert.equal(stale, 0);
});
