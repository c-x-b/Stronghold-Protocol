import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { attackDue, clipScale, nearlyOver, runClock, startClock, strikeFrames, swingPlan } from '../../server/sim/attackClock.js';
import { Q32_ONE, Q32_STEP, Q32_EPSILON } from '../../server/sim/periodicTimer.js';
import { allyWindup } from '../../server/sim/ai.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

const v311 = getVersionData('act3autochess@V3_1_1');
after(() => { setGameData(null); resetData(); });

function chessIdOf(raw, charId, golden = false) {
  const id = Object.keys(raw.chess).find((k) => raw.chess[k]?.charId === charId && !!raw.chess[k].isGolden === golden);
  assert.ok(id, `missing ${charId} (golden=${golden})`);
  return id;
}

function makeField({ raw = v311, modeId = 'mode_multi_abyss', round = 6, kind, unit, before = 0 } = {}) {
  setGameData(raw);
  const fillerId = chessIdOf(raw, 'char_1036_fang2', false);
  const earlier = Array.from({ length: before }, (_, i) => ({
    uid: i + 2, chessId: fillerId, row: 9 + (i % 4), col: 2 + Math.floor(i / 4),
  }));
  const h = makeBattle({
    modeId,
    round,
    stageId: 'act3autochess_m02',
    ...(kind ? { kind } : {}),
    autoFinish: false,
    data: new DataSource(raw),
    hooks: [],
    units: [{ uid: 1, row: 10, col: 8, dir: 'RIGHT', ...unit }, ...earlier],
    enemies: [],
  });
  h.b.start();
  const u = h.unit(1);
  return { ...h, u, finish() { h.invariants(); assert.equal(h.b.errorCount, 0); } };
}

function measureCadence(h, swingCount = 4) {
  const { b, u, step } = h;
  h.spawn('enemy_1046_agent', { pos: [Math.round(u.y), Math.round(u.x)], mods: { speedMul: 0, hpMul: 1000, atkMul: 0 } });
  const hits = [];
  b.on('attack', (c) => { if (c.attacker === u) hits.push(b.tickCount); });
  for (let i = 0; i < 600 && hits.length < swingCount; i++) step();
  assert.equal(hits.length, swingCount, `only observed ${hits.length} hits`);
  return hits.slice(1).map((t, i) => t - hits[i]);
}

test('strike events use the native clip scale and the first frame reaching the event', () => {
  assert.equal(clipScale(2, 0.1), 0.1);
  assert.equal(strikeFrames(1.5, 2, 0.1), 5);
  assert.equal(strikeFrames(0, 1, 1), 1);
  assert.equal(strikeFrames(0.433, 1, 1.2, 2), 16);
  assert.equal(strikeFrames(0.433, 1, 1.2), 14);
  assert.equal(strikeFrames(0.067, 1, 2, -1), 5);
  assert.equal(strikeFrames(0.067, 1, 2), 3);
  // A terminal event stays on the final tick of its clip.
  for (const [length, ticks] of [[0.167, 5], [0.2, 6], [0.033, 1]]) {
    assert.equal(strikeFrames(length, length, length), ticks);
  }
});

test('half-frame tolerance is strict, applies to filled clips only and uses the native epsilon', () => {
  const edge = Q32_STEP / 2 - Q32_EPSILON;
  const u = { atkFull: true };
  assert.ok(nearlyOver(u, (edge - 1) / Q32_ONE));
  // The floating epsilon is slightly smaller than 42950 raw Q32 units.
  assert.ok(nearlyOver(u, edge / Q32_ONE));
  assert.ok(!nearlyOver(u, (edge + 1) / Q32_ONE));
  assert.ok(!nearlyOver(u, Q32_STEP / (2 * Q32_ONE) - 1e-5));
  assert.ok(!nearlyOver({ atkFull: false }, (edge - 1) / Q32_ONE));
});

test('short clips and stretched clips differ by a cooldown tick', () => {
  const calc = (hit, dur, bat, aspd, max) => {
    const T = bat * 100 / aspd;
    const u = { atkCd: 0, altCd: 0, _cdTick: 0 };
    startClock(u, 0, T, swingPlan({ hit, dur, max }, T));
    for (let tick = 1; tick <= 90; tick++) {
      if (attackDue(u, tick)) return tick;
      runClock(u, tick);
    }
    assert.fail('attack did not become ready');
  };
  assert.equal(calc(0.367, 1.033, 1.6, 100, 1), 49); // Pith: 31f clip vs 48f interval -> 49
  assert.equal(calc(0.367, 1.0, 1.2, 100, 1), 37);   // Estelle: 30f clip vs 36f interval -> 37
  assert.equal(calc(0.533, 1.3, 1.5, 100, 1), 46);   // Contrail: 39f clip vs 45f interval -> 46

  // Equal-length clips reset cooldown via HALF_FRAME on OnCastEnd
  assert.equal(calc(0.067, 1.0, 1.0, 106, -1), 28); // Greythroat 106 ASPD (28.30f -> 28)
  assert.equal(calc(0.433, 1.2, 1.2, 100, -1), 36); // Utage 100 ASPD
  assert.equal(calc(0.433, 1.2, 1.2, 162.5, -1), 22); // Utage normal half-HP
  assert.equal(calc(0.433, 1.2, 1.2, 100 + 100 * 0.5 / 0.7, -1), 21); // Utage gold half-HP
  assert.equal(calc(0.567, 1.2, 1.0, 100, -1), 30); // Archetto 100 ASPD

  // Extended/uncapped maxAnimScale stretches shorter clips to equal-length (no +1)
  assert.equal(calc(0.533, 1.2, 1.25, 100, -1), 38); // Astesia: dur=1.2 < bat=1.25, uncapped
  assert.equal(calc(0.433, 1.0, 1.2, 100, 2), 36);         // Specter: dur=1.0 < bat=1.2, maxScale=2

  // Same short clip sped up until interval <= dur switches cleanly from short-anim (+1) to HALF_FRAME
  assert.equal(calc(0.367, 1.033, 1.6, 160, 1), 30); // Pith at 160 ASPD: 1.0s < 1.033s -> 30
});

test('regular V3.1.1 continuous attack cadence matches client for short-anim and equal-length operators', () => {
  // Short-animation operators: Pith (49), Estelle (37), Contrail (46)
  for (const [charId, expectedTicks] of [
    ['char_616_pithst', 49],
    ['char_127_estell', 37],
    ['char_4165_ctrail', 46],
  ]) {
    const h = makeField({ unit: { chessId: chessIdOf(v311, charId, false) } });
    assert.deepEqual(measureCadence(h, 4), [expectedTicks, expectedTicks, expectedTicks]);
    h.finish();
  }

  // Equal-length / uncapped operators must NOT get +1: Greythroat (28 @ 106 ASPD), Archetto (30), Specter (36), Astesia (38)
  for (const [charId, expectedTicks] of [
    ['char_367_swllow', 28],
    ['char_332_archet', 30],
    ['char_143_ghost', 36],
    ['char_274_astesi', 38],
  ]) {
    const h = makeField({ unit: { chessId: chessIdOf(v311, charId, false) } });
    // Greythroat opens with a five-tick lead, so only the first pair of releases is closer.
    assert.deepEqual(measureCadence(h, 4), [charId === 'char_367_swllow' ? 23 : expectedTicks, expectedTicks, expectedTicks]);
    h.finish();
  }
});

test('regular V3.1.1 Utage hits on +9 at normal half-HP, +8 at gold half-HP, and +14 at 100 ASPD', () => {
  for (const [gold, expectedHalfWind] of [[false, 9], [true, 8]]) {
    // Round 6 first slot (A=79) has already settled to half-HP before battle starts.
    for (const spawnTick of [0, 1, 2]) {
      const h = makeField({ unit: { chessId: chessIdOf(v311, 'char_337_utage', gold) } });
      const { b, u, step, finish } = h;
      const hits = [];
      b.on('attack', (c) => { if (c.attacker === u) hits.push(b.tickCount); });
      if (spawnTick > 0) step(spawnTick);
      h.spawn('enemy_1046_agent', { pos: [10, 8], mods: { speedMul: 0, hpMul: 100, atkMul: 0 } });
      step(); // starts swing on tick spawnTick (tickCount increments at end of step)
      assert.ok(u.swing);
      assert.equal(u.swing.wind, expectedHalfWind);
      assert.equal(u.swing.at, spawnTick + expectedHalfWind);
      step(expectedHalfWind);
      assert.deepEqual(hits, [spawnTick + expectedHalfWind]);
      finish();
    }
  }

  // At 100 ASPD (before talent refresh at n=38), Utage strikes at +14; on refresh step n=38 still +14; on n=39 +9/+8.
  for (const [gold, postWind] of [[false, 9], [true, 8]]) {
    for (const n of [37, 38, 39]) {
      const h = makeField({ round: 5, before: 9, unit: { chessId: chessIdOf(v311, 'char_337_utage', gold) } });
      const { u, step, finish } = h;
      step(n - 32);
      h.spawn('enemy_1046_agent', { pos: [10, 8], mods: { speedMul: 0, hpMul: 100, atkMul: 0 } });
      step();
      assert.equal(u.swing.wind, n <= 38 ? 14 : postWind);
      finish();
    }
  }
});

test('opening ASPD refresh records previousInterval even when rounded interval does not change', () => {
  // Round 5 before=9: Utage starts at A=31; at n=38 she refreshes to 162.5 ASPD (interval=22/30).
  // A tiny HP tweak before n=45 changes intervalExact without changing rounded interval (still 22/30).
  const h = makeField({ round: 5, before: 9, unit: { chessId: chessIdOf(v311, 'char_337_utage', false) } });
  const { b, u, step, finish } = h;
  step(7); // n=38: refreshed to 162.5 ASPD
  const prevInterval = u.s.interval;
  const prevExact = u.s.intervalExact;
  step(6); // n=44
  b.dealDamage({ source: null, target: u, amount: 1, type: 'true' });
  step(); // n=45: talent refreshes with slightly higher ASPD, same rounded interval
  assert.equal(u.s.interval, prevInterval);
  assert.notEqual(u.s.intervalExact, prevExact);
  assert.equal(u.skill._openingAspd.changedAt, b.tickCount - 1);
  assert.equal(u.skill._openingAspd.previousInterval, prevExact);
  finish();
});

test('regular V3.1.1 Pith, Contrail and Estelle match client timings', () => {
  for (const [charId, expectedWind] of [
    ['char_616_pithst', 12],
    ['char_4165_ctrail', 17],
    ['char_127_estell', 12],
  ]) {
    const h = makeField({ unit: { chessId: chessIdOf(v311, charId, false) } });
    const { b, u, step, finish } = h;
    assert.equal(allyWindup(b, u), expectedWind);
    const hits = [];
    b.on('attack', (c) => { if (c.attacker === u) hits.push(b.tickCount); });
    h.spawn('enemy_1046_agent', { pos: [10, 8], mods: { speedMul: 0, hpMul: 100, atkMul: 0 } });
    step();
    assert.equal(u.swing.wind, expectedWind);
    step(expectedWind);
    assert.deepEqual(hits, [expectedWind]);
    finish();
  }
});
