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
const soldier = 'enemy_1169_duphlx', leader = 'enemy_1169_duphlx_2';
test('Phalanx defense counts other sources of both ranks at birth and on re-entry', () => {
  const { b, put, step } = field();
  const t = put(leader, 9);
  const { def, res } = t.s;
  const a = put(soldier, 7.5), c = put(leader, 10.5);
  assert.equal(t.s.def, def + 400);
  assert.equal(t.s.res, res);
  assert.equal(c.s.def, def + 200);
  put('enemy_1174_duholy_2', 9);
  for (let i = 0; i < 2; i++) {
    a.x = 7.45;
    step();
    assert.equal(t.s.def, def + 200);
    a.x = 7.5;
    step();
    assert.equal(t.s.def, def + 400);
  }
  b.kill(a);
  assert.equal(t.s.def, def + 200);
  b.leak(c);
  assert.equal(t.s.def, def);
  assert.equal(b.errorCount, 0);
});

test('Phalanx keeps coverage through stun and unblock, drops dead recipients', () => {
  const { b, put, step, unit } = field();
  const t = put(soldier, 6);
  const def = t.s.def;
  const a = put(leader, 7);
  step(4);
  assert.equal(t.blockedBy, unit(1));
  b.applyStatus(a, 'stun', { duration: 1 });
  b.retreat(unit(1));
  step();
  assert.equal(t.blockedBy, null);
  assert.equal(t.s.def, def + 200);
  b.kill(t);
  const later = put(soldier, 6);
  assert.equal(later.s.def, def + 200);
  b.kill(a);
  assert.equal(later.s.def, def);
  step();
  assert.equal(b.errorCount, 0);
});

test('motion is reconciled after the projectile phase and mixed ranks stay separate outside regulation', () => {
  for (const round of [11, 14]) {
    const { b, put, step } = field({ round });
    const t = put(leader, 9);
    const def = t.s.def;
    const a = put(soldier, 8);
    step(16);
    const before = def + (round === 11 ? 200 : 0);
    assert.equal(t.s.def, before);
    let seen;
    b.addProjectile({ from: t, target: t, speed: 10, source: t, visual: 'bolt', onHit: () => { seen = t.s.def; } });
    step(); // Native projectiles cannot land in their creation tick.
    assert.equal(seen, undefined);
    a.x = 6;
    step();
    assert.equal(seen, before);
    assert.equal(t.s.def, def);
  }
});
