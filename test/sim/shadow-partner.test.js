import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(resetData);

function field({ version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const raw = getVersionData(version);
  const wall = chessRec({ id: 'wall', skill: null, stats: { blockCnt: 3, atk: 0 } });
  const h = makeBattle({
    data: { ...raw, chess: { wall } }, content: 'generic', extraContent: [enemies],
    units: [{ uid: 1, chessId: 'wall', row: 10, col: 6 }],
    modeId: 'mode_multi_abyss', round: 11, autoFinish: false, ...opts,
  });
  h.b.start();
  const put = (id, x) => {
    const pos = [10, x];
    return h.spawn(id, { pos, route: { start: pos, end: pos, steps: [{ t: 'wait', s: 999 }] } });
  };
  return { ...h, put };
}
const blade = 'enemy_1175_dushdo_2', guard = 'enemy_1174_duholy_2';
function bat(e, expected) { assert.ok(Math.abs(e.s.bat - expected) < 1e-6, String(e.s.bat)); }

test('each Shadow Blade checks every partner at its own radius, without stacking', () => {
  for (const positions of [[10.5, 8.5], [8.5, 10.5]]) {
    const { b, step, put } = field();
    const e = put(blade, 8);
    const partners = positions.map(x => put(guard, x));
    step(16);
    bat(e, 0.8);
    partners[0].x = partners[1].x = 8.5;
    step(15);
    bat(e, 0.8);
    b.kill(partners[0]);
    step(20);
    bat(e, 0.8);
    partners[1].x = 10.5;
    step(30); // existing pulse and expiry
    bat(e, 2.1);
    partners[1].x = 8.5;
    step(15);
    bat(e, 0.8);
    assert.equal(b.errorCount, 0);
  }
});

test('partner eligibility survives control and loss of the blocker, but not partner loss', () => {
  const { b, put, step, unit } = field();
  const e = put(blade, 6), partner = put(guard, 6.5);
  step(4);
  assert.equal(e.blockedBy, unit(1));
  b.retreat(unit(1));
  b.applyStatus(e, 'stun', { duration: 2 });
  step(16);
  assert.equal(e.blockedBy, null);
  bat(e, 0.8);
  b.leak(partner);
  step(30);
  bat(e, 2.1);
});

test('the partner search on other fields keeps its original first-candidate behavior', () => {
  const { put, step } = field({ round: 14 });
  const e = put(blade, 8);
  put(guard, 10.5);
  put(guard, 8.5);
  step(16);
  bat(e, 2.1);
});
