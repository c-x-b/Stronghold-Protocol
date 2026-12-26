import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { allyAttackCooldown, allyWindup } from '../../server/sim/ai.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', skillIndex = 2, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const h = makeBattle({
    data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, autoFinish: false, hooks: [],
    units: [{ uid: 1, row: 10, col: 3, chessId: 'chess_char_5_25_' + grade, skillIndex }], ...opts,
  });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  const spawn = (distance = 2) => h.spawn('enemy_1046_agent',
    { pos: [10, 3 + distance], mods: { hpMul: 1000, speedMul: 0, defMul: 0 } });
  u.skill.opReadyAt = Infinity;
  const launches = [];
  b.on('attack', ({ attacker }) => { if (attacker === u) launches.push(b.tickCount); });
  return { ...h, u, spawn, launches, check() { assert.equal(b.errorCount, 0); h.invariants(); } };
}

test('Tocka opens either arrow with Begin once, then loops across a mark and target change', () => {
  for (const grade of ['a', 'b']) for (const snow of [false, true]) {
    const { b, u, step, spawn, launches, check } = field({ grade });
    step(2);
    if (snow) b.addBuff(u, { key: 'tocka:snow' });
    const first = spawn();
    assert.equal(allyWindup(b, u), 6); // a timing query cannot spend Begin
    step();
    assert.equal(u.swing.wind, 6);
    step(5);
    assert.deepEqual(launches, []);
    step();
    assert.deepEqual(launches, [8]);
    const next = spawn(2.25);
    b.kill(first);
    if (!snow) b.addBuff(u, { key: 'tocka:snow' });
    step(57);
    assert.equal(u.swing.targets[0].id, next.id);
    assert.equal(u.swing.wind, 2);
    step(2);
    assert.deepEqual(launches, [8, 67]);
    check();
  }
});

test('Tocka scales both parts together, capping playback length separately from cooldown', () => {
  for (const [aspd, first, end, cycle, next, loopEnd] of [
    [-50, 7, 68, 127, 2, 63], [0, 6, 63, 63, 2, 63], [50, 4, 42, 42, 1, 42], [100, 3, 32, 32, 1, 32],
  ]) {
    const { b, u, step, spawn, launches, check } = field();
    b.addBuff(u, { key: 'speed', mods: { aspd } });
    const timing = {};
    assert.equal(Math.round(allyAttackCooldown(b, u, timing) * 30), cycle);
    assert.equal(timing.endFrame, end);
    spawn();
    step();
    assert.equal(u.swing.wind, first);
    assert.equal(Math.round(allyAttackCooldown(b, u, timing) * 30), cycle);
    assert.equal(timing.endFrame, loopEnd);
    step(cycle + next);
    assert.deepEqual(launches, [first, cycle + next]);
    check();
  }
});

test('Tocka locks playback at swing start and never launches an interrupted Begin', () => {
  const { b, u, step, spawn, launches, check } = field();
  spawn();
  step();
  b.applyStatus(u, 'stun', { duration: 1 });
  step(7);
  assert.deepEqual(launches, []);
  b.retreat(u);
  assert.ok(b.redeploy(u, { free: true }));
  u.skill.opReadyAt = Infinity;
  step();
  assert.equal(u.swing.wind, 6);
  b.addBuff(u, { key: 'speed', mods: { aspd: 100 } });
  step(6);
  assert.deepEqual(launches, [14]);
  check();
});

test('active S3, other skills and non-regulation Tocka keep their own windup', () => {
  const { u, b, runUntil, check } = field();
  assert.ok(u.skill.activate('test', { free: true }));
  assert.ok(runUntil(() => u.skill.active, 2));
  assert.equal(allyWindup(b, u), 2);
  check();
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }, { skillIndex: 1 }]) {
    const h = field(opts);
    assert.equal(allyWindup(h.b, h.u), 2);
    h.check();
  }
});
