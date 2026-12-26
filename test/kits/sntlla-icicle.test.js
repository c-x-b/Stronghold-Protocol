import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', version = 'act3autochess@V3_1_1', count = 1, skillIndex = 1, ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const h = makeBattle({
    data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 6, autoFinish: false, hooks: [],
    units: Array.from({ length: count }, (_, i) => ({
      uid: i + 1, row: 10 + i, col: 3, chessId: 'chess_char_4_27_' + grade, skillIndex,
    })), ...opts,
  });
  const { b } = h;
  b.start();
  const target = (col = 4) => h.spawn('enemy_1046_agent', { pos: [10, col], mods: { speedMul: 0, hpMul: 100 } });
  const foe = target(), casts = [], events = [], u = h.unit(1);
  b.on('damaged', ({ source, target, dmg }) => {
    if (dmg.tags?.includes('iceSpike')) events.push([b.tickCount, 'damage', source.id, target.id, dmg.amount]);
  });
  b.on('statusApplied', ({ status, duration }) => events.push([b.tickCount, status, duration]));
  b.on('attack', ({ attacker, isSkill }) => { if (isSkill) casts.push([b.tickCount, attacker.id]); });
  for (const unit of b.allyUnits) {
    unit.skill.gainSp(1000);
    assert.ok(unit.skill.activate('test'));
  }
  const spikes = () => h.eventsOf('fx').filter(e => e[1] === 'iceSpike').map(e => e.slice(2, 4));
  return { ...h, u, foe, target, casts, events, spikes, clean() { assert.equal(b.errorCount, 0); h.invariants(); } };
}

test('an attached icicle waits 18 coroutine passes from its first movement update, then samples once', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, foe, step, casts, events, spikes, clean } = field({ grade });
    const waiting = () => (b._hooks.tick ?? []).filter(h => h.owner === u).length;
    const baseline = waiting();
    step(); // t0: chosen tile, no arrival check during initialization
    assert.deepEqual(spikes(), [[5, 11]]);
    assert.equal(waiting(), baseline);
    step(); // t1: already at that tile, starts the fixed wait
    assert.equal(waiting(), baseline + 1);
    u.skill.stop();
    step(16); // through t17
    assert.deepEqual(events, []);
    step();
    assert.deepEqual(events, [[18, 'damage', u.id, foe.id, grade === 'a' ? 440.7 : 608.25], [18, 'cold', 1]]);
    assert.equal(foe.findBuff('cold').timeLeft, 1);
    assert.equal(waiting(), baseline);
    step();
    assert.deepEqual(casts, [[18, u.id]]);
    assert.equal(events.length, 2);
    clean();
  }
});

test('only enemies inside the selected splash at Stop are hit, with no reroll for an empty tile', () => {
  for (const enter of [false, true]) {
    const { b, u, foe, target, step, events, spikes, clean } = field();
    const arriving = target(8);
    const rng = b.rng.clone();
    rng();
    step(10); // past the old impact time
    assert.deepEqual(events, []);
    u.skill.stop();
    foe.x = 8;
    step(8);
    if (enter) arriving.x = 5;
    step();
    assert.deepEqual(events, enter ? [[18, 'damage', u.id, arriving.id, 440.7], [18, 'cold', 1]] : []);
    assert.deepEqual(spikes(), [[5, 11]]);
    assert.equal(b.rng.state(), rng.state());
    clean();
  }
});

test('left, right and centre casts keep independent waits and one random choice per cast', () => {
  const { b, u, step, casts, spikes, clean } = field();
  const rng = b.rng.clone();
  rng(); rng(); rng();
  step(31);
  u.skill.stop();
  step(19);
  assert.deepEqual(spikes(), [[5, 11], [3, 9], [5, 10]]);
  assert.deepEqual(casts, [[18, u.id], [33, u.id], [48, u.id]]);
  assert.equal(b.rng.state(), rng.state());
  clean();
});

test('two casters keep separate pending impacts through retreat or defeat', () => {
  for (const exit of ['retreat', 'kill']) {
    const { b, u, step, unit, spikes, casts, target, clean } = field({ count: 2 });
    const other = unit(2);
    const second = target();
    second.y = 12;
    step(2);
    b[exit](u);
    other.skill.stop();
    step(16);
    assert.deepEqual(casts, []);
    step(2);
    assert.equal(spikes().length, 2);
    assert.deepEqual(casts, [[18, u.id], [18, other.id]]);
    clean();
  }
});

test('S1 creates no icicles and other rulesets retain the original nine-step S2 delay', () => {
  const s1 = field({ skillIndex: 0 });
  s1.step(20);
  assert.deepEqual(s1.spikes(), []);
  s1.clean();
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const { step, events, clean } = field(opts);
    step(9);
    assert.deepEqual(events, []);
    step();
    assert.equal(events[0][0], 9);
    clean();
  }
});
