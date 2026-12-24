import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../../server/sim/Battle.js';
import { buildBattleSpec, createBattleFromSpec } from '../../server/sim/spec.js';
import { enemyRec, flatStage } from '../helpers/battleHarness.js';

const current = 'act3autochess@V3_1_1';
const modeId = 'mode_multi_abyss';
const waveId = 'regular';
const slot = (time, extra) => ({ time, routeIndex: 0, count: 1, interval: 0, ...extra });
const run = (time, actionIndex, extra) => ({ time, actionIndex, enemyKey: 'enemy_walker', ...extra });
function field(template, spawns, opts = {}, version = current) {
  const data = {
    config: { version: { id: version } },
    enemies: { enemy_walker: enemyRec({ key: 'enemy_walker', hp: 5000, speed: 0 }) },
    waves: { [waveId]: { spawns: template, usedBy: [{ modeId, round: 1 }] } },
  };
  return new Battle({ modeId, round: 1, waveId, stage: flatStage(), data, spawns, content: 'none', ...opts });
}
function ticks(b) {
  assert.equal(b.errorCount, 0);
  return b._pending.map((p) => Math.round(p.time * 30));
}

test('a negative first preview sets the origin of the whole wave, even for another route', () => {
  const b = field([slot(2, { autoPreviewRoute: true }), slot(1, { routeIndex: 1 })],
    [run(2, 0), run(1, 1, { routeIndex: 1 })]);
  assert.deepEqual(ticks(b), [77, 108]);
  assert.equal(b.total, 2);
  assert.deepEqual(b._pending.map((p) => p.seq), [2, 1]);
});

test('regular waves round each wait separately, including ties, sub-tick intervals and no previews', () => {
  const b = field([slot(0), slot(0), slot(0.001), slot(3, { count: 3, interval: 3.75 })], [
    run(0, 0), run(0, 1), run(0.001, 2), run(3, 3, { count: 3, interval: 3.75 }),
  ]);
  assert.deepEqual(ticks(b), [15, 16, 18, 109, 223, 337]);
  assert.equal(b.total, 6);
});

test('own and bounty runs share one interval but each preview only once per original action', () => {
  const template = [slot(6, { count: 5, interval: 2, autoPreviewRoute: true })];
  const spawns = [run(6, 0), run(10, 0), run(14, 0),
    run(8, 0, { tag: 'bounty' }), run(12, 0, { tag: 'bounty' })];
  const before = structuredClone(spawns);
  const b = field(template, spawns);
  assert.deepEqual(ticks(b), [199, 260, 321, 382, 443]);
  assert.deepEqual(b._pending.map((p) => p.seq), [1, 4, 2, 5, 3]);
  assert.deepEqual(spawns, before);
  assert.equal(b.total, 5);
  const spec = buildBattleSpec({ modeId, round: 1, waveId, spawns });
  assert.deepEqual(ticks(createBattleFromSpec(spec, b.data, { content: 'none' })), ticks(b));
});

test('a preview yields without spawning an enemy or changing the denominator', () => {
  const b = field([slot(3, { autoPreviewRoute: true })], [run(3, 0)]);
  const starts = [];
  b.on('enemySpawn', () => starts.push(b.tickCount));
  b.start();
  for (let i = 0; i < 107; i++) b.step();
  assert.deepEqual(starts, []);
  assert.equal(b.total, 1);
  assert.equal(b.finished, false);
  b.step();
  assert.deepEqual(starts, [107]);
  assert.equal(b.errorCount, 0);
});

test('a custom or incomplete action list keeps all explicit times, including earlier valid entries', () => {
  const template = [slot(2, { autoPreviewRoute: true }), slot(7)];
  for (const last of [run(8, 1), run(7, undefined), run(7, 2), run(7, 1, { routeIndex: 1 })]) {
    const b = field(template, [run(2, 0), last]);
    assert.deepEqual(ticks(b), [60, last.time * 30]);
  }
});

test('a known template in the matching regular field is required', () => {
  const tpl = [slot(2, { autoPreviewRoute: true })], spawns = [run(2, 0)];
  for (const opts of [{ modeId: 'mode_single_abyss' }, { modeId: 'mode_multi_normal' }, { round: 2 },
    { round: 14 }, { kind: 'unite' }, { kind: 'boss' }, { waveId: null }, { waveId: 'other' }]) {
    assert.deepEqual(ticks(field(tpl, spawns, opts)), [60]);
  }
  for (const version of ['act3autochess@V3_1', 'act2autochess', 'act1autochess']) {
    assert.deepEqual(ticks(field(tpl, spawns, {}, version)), [60]);
  }
});

test('equal offsets exchange across the midpoint and still consume separate updates', () => {
  const b = field([slot(1), slot(1), slot(1), slot(1)], [run(1, 0), run(1, 1), run(1, 2), run(1, 3)]);
  assert.deepEqual(ticks(b), [45, 46, 47, 48]);
  assert.deepEqual(b._pending.map((p) => p.seq), [3, 4, 1, 2]);
  assert.equal(b.total, 4);
});

test('a preview is appended after its own spawn before partitioning the whole queue', () => {
  const pair = [run(3, 0), run(3, 1)];
  const a = field([slot(3), slot(3)], pair);
  const b = field([slot(3), slot(3, { autoPreviewRoute: true })], pair);
  assert.deepEqual(a._pending.map((p) => p.seq), [2, 1]);
  assert.deepEqual(b._pending.map((p) => p.seq), [1, 2]);
  assert.deepEqual(ticks(b), [107, 108]);
  assert.equal(b.total, 2);
});

test('a positive wait of exactly half a step rounds to even with a one-step minimum', () => {
  const dt = 143165440 / 0x100000000;
  for (const [steps, tick] of [[0.5, 16], [1.5, 17], [2.5, 17], [3.5, 19]]) {
    const time = dt * steps;
    assert.deepEqual(ticks(field([slot(time)], [run(time, 0)])), [tick]);
  }
});
