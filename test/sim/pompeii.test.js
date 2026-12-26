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
