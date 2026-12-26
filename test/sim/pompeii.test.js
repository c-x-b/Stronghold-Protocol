import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(resetData);
const key = 'enemy_1050_lslime';
function field({ version = 'act3autochess@V3_1_1', distance = 1.9, custom, ...opts } = {}) {
  const raw = getVersionData(version);
  const wall = chessRec({ id: 'wall', skill: { spType: 'INCREASE_WHEN_TAKEN_DAMAGE', spCost: 10, initSp: 0, duration: 2, trigger: { rule: 'TAKE_DAMAGE' } }, stats: { blockCnt: 3, atk: 0, def: 0, maxHp: 100000 } });
  const h = makeBattle({
    data: { ...raw, chess: { wall } }, content: 'generic', extraContent: [enemies],
    units: [{ uid: 1, chessId: 'wall', row: 10, col: 6 }],
    modeId: 'mode_multi_abyss', round: 6, autoFinish: false, ...opts,
  });
  const { b } = h;
  b.start();
  const pos = [10, 6 + distance];
  const e = h.spawn(key, { pos, ...(custom ? { def: { ...raw.enemies[key] } } : {}), route: { start: pos, end: pos, steps: [{ t: 'wait', s: 999 }] } });
  const u = h.unit(1), hits = [];
  b.on('damaged', c => { if (c.target === u) hits.push(c); });
  const hit = () => b.dealDamage({ source: e, target: u, amount: 1, type: 'arts', isAttack: true });
  return { ...h, e, u, hits, hit };
}

test('repeated attacks extend the burn without resetting the next tick or stacking it', () => {
  const { b, u, step, hit, hits, e } = field();
  e.atkCd = 999;
  hit();
  const burn = u.findBuff('ab:burnDot');
  step(9);
  assert.equal(hits.length, 1);
  hit();
  assert.equal(u.findBuff('ab:burnDot'), burn);
  assert.equal(burn.timeLeft, 10);
  step();
  assert.equal(hits.length, 3);
  assert.equal(hits.at(-1).amount, 20);
  b.removeBuff(u, 'ab:burnDot');
  step(10);
  assert.equal(hits.length, 3);
  hit();
  assert.notEqual(u.findBuff('ab:burnDot'), burn);
  step(9);
  assert.equal(hits.length, 4);
});

test('custom records retain the replacement burn', () => {
  const { u, hit, step } = field({ custom: true });
  hit();
  const burn = u.findBuff('ab:burnDot');
  step(9);
  hit();
  assert.notEqual(u.findBuff('ab:burnDot'), burn);
});

test('a flying ally does not consume one of four attack slots and can be selected on landing', () => {
  const tiles = [[10, 6], [10, 7], [9, 8], [10, 9], [11, 8]];
  const { e, b, runUntil, unit } = field({
    units: tiles.map(([row, col], i) => ({ uid: i + 1, chessId: 'wall', row, col })),
  });
  const shots = [];
  b.on('attack', c => { if (c.attacker === e) shots.push(c.targets.map(t => t.uid).sort()); });
  unit(5).motion = 'FLY';
  assert.ok(runUntil(() => shots.length, 6));
  assert.deepEqual(shots[0], [1, 2, 3, 4]);
  unit(5).motion = 'WALK';
  unit(1).motion = 'FLY';
  assert.ok(runUntil(() => shots.length === 2, 6));
  assert.deepEqual(shots[1], [2, 3, 4, 5]);
});
