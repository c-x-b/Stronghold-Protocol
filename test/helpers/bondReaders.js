import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, chessRec } from './battleHarness.js';

export const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' vs ' + b);

export function readers(id, { count = 2, layers = 0, version = 'act3autochess@V3_1_1', overrides, items = [], ...opts } = {}) {
  const raw = getVersionData(version);
  const chess = {};
  const units = ['member', 'ranged', 'melee', 'flex'].map((key, i) => {
    chess[key] = chessRec({ id: key, skill: null, stats: { maxHp: 1000, atk: 1000, def: 1000 },
      bonds: i === 0 ? [id] : [], position: i === 1 ? 'RANGED' : 'MELEE', placeOnRanged: i === 3 });
    return { uid: i + 1, chessId: key, row: 10, col: 4 + i, items: i < 2 ? items : [] };
  });
  const data = { ...raw, chess: { ...raw.chess, ...chess } };
  setGameData(data);
  const players = [{ playerId: 'p1', seat: 0, side: 'L', units, bondEffectOverrides: overrides,
    bonds: { [id]: { count, active: true, tier: count >= raw.bonds[id].thresholds[1] ? 2 : 1, layers } } }];
  const h = makeBattle({ data, players, modeId: 'mode_multi_abyss', round: 4, autoFinish: false, ...opts });
  const { b, unit } = h;
  b.start();
  const renew = u => {
    b.retreat(u);
    assert.ok(b.redeploy(u, { free: true }));
  };
  const add = n => b.addTempLayers('p1', id, n);
  const remove = n => b.removeTempLayers('p1', id, n);
  assert.equal(b.errorCount, 0);
  return { ...h, a: unit(1), v: unit(2), melee: unit(3), flex: unit(4), renew, add, remove };
}
