import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(resetData);

const keys = ['enemy_1403_gunsho', 'enemy_1403_gunsho_2'];
const post = chessRec({ id: 'post', profession: 'SNIPER', rangeGrid: [[0, 0]], skill: null,
  stats: { maxHp: 1e6, atk: 0, def: 0, blockCnt: 0 } });

function volley({ version = 'act3autochess@V3_1_1', key = keys[0], axis = [0, -1], ...opts } = {}) {
  const [dr, dc] = axis;
  const y = dr < 0 ? 12 : 9;
  const h = makeBattle({
    data: { ...getVersionData(version), chess: { post } }, content: 'generic', extraContent: [enemies],
    modeId: 'mode_multi_abyss', round: 11, autoFinish: false,
    units: [2, 3].map((d, i) => ({ chessId: 'post', uid: i + 1, row: y + dr * d, col: 7 + dc * d })),
    ...opts,
  });
  const { b } = h;
  b.start();
  const e = h.spawn(key, { pos: [y, 7], route: { start: [y, 7], end: [y, 7], steps: [{ t: 'wait', s: 999 }] } });
  const fired = [], hits = [];
  const original = b.addProjectile;
  b.addProjectile = function (p) {
    if (p.source === e) fired.push([b.tickCount, p.target.uid]);
    return original.call(this, p);
  };
  b.on('damaged', c => { if (c.source === e) hits.push([b.tickCount, c.target.uid, c.amount]); });
  h.step(60);
  assert.deepEqual(h.eventsOf('cast').filter(ev => ev[1] === e.id), [['cast', e.id, 0, 0, 1.567]]);
  const step = n => { h.step(n); assert.equal(b.errorCount, 0); };
  return { b, e, first: h.unit(1), step, fired, hits };
}

test('CrossAttack fires at the Skill event in all three directions, then twice at 0.1 s intervals', () => {
  for (const key of keys) for (const axis of [[0, -1], [-1, 0], [1, 0]]) {
    const { e, fired, hits, step } = volley({ key, axis });
    step(31);
    assert.deepEqual(fired, []);
    step(1);
    assert.deepEqual(fired, [[91, 1]]);
    step(6);
    assert.deepEqual(fired, [[91, 1], [94, 1], [97, 1]]);
    assert.deepEqual(hits, []);
    step(16);
    assert.ok([103, 104].includes(hits[0][0]));  // A two-tile flight is on a tick boundary.
    assert.deepEqual(hits, [0, 3, 6].map(gap => [hits[0][0] + gap, 1, e.s.atk]));
    step(175);
    assert.equal(fired.length, 3);
    step(1);
    assert.deepEqual(fired[3], [289, 1]);
  }
});

test('a brief interruption at any point before release cancels the volley', () => {
  for (const tick of [12, 31]) for (const status of ['stun', 'silence', 'death']) {
    const { b, e, step, fired } = volley();
    step(tick);
    if (status === 'death') b.kill(e);
    else b.applyStatus(e, status, { duration: 0.1 });
    step(45);
    assert.deepEqual(fired, []);
  }
});

test('interrupting after release leaves the airborne bolt and cancels later shots', () => {
  for (const status of ['stun', 'death']) {
    const { b, e, step, fired, hits } = volley();
    step(32);
    if (status === 'death') b.kill(e);
    else b.applyStatus(e, status, { duration: 0.1 });
    step(24);
    assert.deepEqual(fired, [[91, 1]]);
    assert.deepEqual(hits, [[103, 1, e.s.atk]]);
  }
});

test('each bolt uses the original axis and looks up the first remaining ally at release', () => {
  const { b, first, step, fired } = volley();
  step(31);
  b.retreat(first);
  step(8);
  assert.deepEqual(fired, [[91, 2], [94, 2], [97, 2]]);
});

test('legacy CrossAttack timing stays immediate outside current regular multiplayer', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { modeId: 'mode_single_19' }, { round: 14 }]) {
    const { fired } = volley(opts);
    assert.deepEqual(fired, [[59, 1]]);
  }
});
