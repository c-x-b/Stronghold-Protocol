import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ pair = false, grade = 'a', ...opts } = {}) {
  const raw = getVersionData('act3autochess@V3_1_1');
  setGameData(raw);
  const caster = 'chess_char_5_25_' + grade;
  const units = [caster, 'chess_char_3_23_a', 'chess_char_3_23_a'].map((chessId, i) =>
    ({ uid: i + 1, row: 10, col: 3 + i, dir: 'RIGHT', chessId, skillIndex: i ? 1 : 2 }));
  if (pair) units.push({ uid: 4, row: 11, col: 3, dir: 'RIGHT', chessId: caster, skillIndex: 2 });
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, autoFinish: false, units, ...opts });
  const { b, unit, runUntil } = h;
  b.start();
  const u = unit(1), a = unit(2), next = unit(3);
  a.skill.setSpTotal(19);
  next.skill.setSpTotal(5);
  assert.ok(u.skill.activate('test', { free: true }));
  if (pair) assert.ok(unit(4).skill.activate('test', { free: true }));
  assert.ok(runUntil(() => u.skill.active, 2));
  const gains = [];
  b.on('spGain', c => { if (c.reason === 'skill') gains.push(c.unit.uid); });
  return { ...h, u, a, next, gains };
}

test('the next holder waits 30 updates even after 29 updates on the previous one', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, a, next, step, gains } = field({ grade });
    step(29);
    assert.deepEqual(gains, []);
    assert.ok(a.skill.activate('test', { free: true }));
    assert.ok(!a.findBuff('tocka:s3:' + u.id));
    assert.ok(next.findBuff('tocka:s3:' + u.id));
    step();
    assert.deepEqual(gains, []);
    step(28);
    b.releaseBlocked(next);
    assert.ok(b.moveRedeploy(next, 12, 6));
    assert.deepEqual(gains, []);
    step();
    assert.deepEqual(gains, [3]);
    assert.equal(b.errorCount, 0);
  }
});

test('S3 consumes the full or locked bar tick and preserves Q32 residuals', () => {
  const { a, u, b, step, gains } = field();
  a.skill.setSpTotal(a.skill.spCost);
  step(30);
  a.skill.setSpTotal(0);
  b.addBuff(a, { key: 'lock', flags: { noSp: true } });
  step(30);
  b.removeBuff(a, 'lock');
  step(29);
  assert.deepEqual(gains, []);
  step();
  assert.deepEqual(gains, [2]);
  step(210);
  assert.equal(gains.length, 8);
  step(30);
  assert.equal(gains.length, 8);
  step();
  assert.equal(gains.length, 9);
  assert.equal(u.mem.tockaSpAcc, undefined);
  assert.equal(b.errorCount, 0);
});

test('two sources tick independently, interrupted or withdrawn sources cannot pay', () => {
  const { u, unit, b, gains, step } = field({ pair: true });
  step(30);
  assert.deepEqual(gains, [2, 2]);
  u.skill.end('interrupt');
  step(30);
  assert.deepEqual(gains, [2, 2, 2]);
  b.retreat(unit(4));
  step(30);
  assert.deepEqual(gains, [2, 2, 2]);
  assert.equal(b.errorCount, 0);
});

test('outside regulation, a transfer retains the original caster clock', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_single_18' }]) {
    const { u, a, step, gains } = field(opts);
    step(29);
    assert.ok(u.mem.tockaSpAcc > 0.9);
    assert.ok(a.skill.activate('test', { free: true }));
    step();
    assert.deepEqual(gains, [3]);
  }
});
