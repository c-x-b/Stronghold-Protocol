import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { FIXED_STEP } from '../../server/sim/constants.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

const current = 'act3autochess@V3_1_1';
const controls = ['stun', 'freeze'];

function ready({ id = '3_22_a', skillIndex = 0, version = current, items = [], speed = false, ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({
    data: new DataSource(data), modeId: 'mode_multi_abyss', round: 5, autoFinish: false, hooks: [],
    units: [{ uid: 1, chessId: 'chess_char_' + id, row: 10, col: 4, dir: 'RIGHT', skillIndex, items }],
    flags: { startOpCooldown: undefined }, ...opts,
  });
  const { b } = h;
  b.start();
  const u = h.unit(1), shots = [];
  b.on('attack', ({ attacker }) => { if (attacker === u) shots.push(b.tickCount); });
  if (speed) {
    b.addBuff(u, { key: 'speed', mods: { aspd: 60 } });
    u.skill.gainSp(u.skill.spCost - u.skill.spTotal - 1, 'test');
  }
  // Force readiness at tick 16 independently of earlier empty searches.
  if (speed) u.atkCd = 17 * b.dt;
  h.step(speed ? 16 : 9);
  assert.equal(u.swing, null);
  assert.ok(Math.abs(u.atkCd - (speed ? b.dt : 0)) < 1e-9);
  const target = h.spawn('enemy_1422_lrsldr', {
    pos: [10, id.startsWith('1_') ? 4 : speed ? 6 : 5], mods: { speedMul: 0, hpMul: 100, atkMul: 0 },
  });
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, u, target, shots, check };
}

// Idle samples an abnormal state before looking for a target. The next state update
// can return to idle but cannot run idle's target search a second time in that tick.
function expectReturn(h) {
  const { b, u } = h;
  assert.equal(u.canAct, true);
  assert.ok(!u.swing);
  assert.equal(u.atkCd, 0);
  h.step();
  assert.ok(!u.swing);
  assert.equal(u.atkCd, 0);
  const start = b.tickCount;
  h.step();
  assert.ok(u.swing);
  assert.equal(u.swing.targets[0], h.target);
  assert.equal(u.swing.at, start + u.swing.wind);
  h.check();
}

test('a ready ordinary attacker waits through removal and the transition back to idle', () => {
  const ids = ['1_02', '1_03', '1_10', '2_01', '2_09', '3_09', '3_22', '4_09', '6_02', '6_09', '6_10'];
  const raw = getVersionData(current);
  let count = 0;
  for (const base of ids) for (const grade of ['a', 'b']) {
    const id = base + '_' + grade;
    for (const skill of raw.chess['chess_char_' + id].skills) {
      if (skill.skillType !== 'MANUAL') continue;
      count++;
      for (const key of controls) {
        const h = ready({ id, skillIndex: skill.index });
        assert.ok(h.b.applyStatus(h.u, key, { duration: FIXED_STEP / 2 }));
        h.step();
        assert.equal(h.u.findBuff(key), null);
        expectReturn(h);
      }
    }
  }
  assert.equal(count, 42);
});

test('renewing control on the exit tick delays the first search and starts a fresh windup', () => {
  for (const key of controls) {
    const h = ready();
    for (const steps of [1, 2]) {
      assert.ok(h.b.applyStatus(h.u, key, { duration: FIXED_STEP * steps }));
      h.step(steps);
      assert.equal(h.u.findBuff(key), null);
      assert.ok(!h.u.swing);
    }
    expectReturn(h);
    assert.equal(h.u.swing.at, 13 + 12);
    h.step(12);
    assert.deepEqual(h.shots, [25]);
    h.check();
  }
});

test('a cleanse during the buff pass differs from a cleanse before the state update', () => {
  for (const key of controls) for (const early of [true, false]) {
    const h = ready();
    const { b, u } = h;
    const cleanse = () => b.removeBuff(u, key);
    if (!early) b.addBuff(u, { key: 'cleanse', duration: FIXED_STEP, onExpire: cleanse });
    assert.ok(b.applyStatus(u, key, { duration: 1 }));
    if (early) cleanse();
    h.step();
    assert.equal(u.findBuff(key), null);
    if (early) assert.equal(u.swing.at, 21);
    else expectReturn(h);
    h.check();
  }
});

test('idle control does not follow the operator into a new deployment', () => {
  const h = ready();
  const { b, u } = h;
  const life = u._lifeSeq;
  assert.ok(b.applyStatus(u, 'stun', { duration: FIXED_STEP }));
  b.addBuff(u, { key: 'replace', duration: FIXED_STEP, onExpire: () => {
    b.retreat(u);
    assert.ok(b.redeploy(u));
  } });
  h.step();
  assert.notEqual(u._lifeSeq, life);
  assert.equal(u.swing.seq, u.deploySeq);
  h.check();
});

test('rejected control, synthetic flags and unrelated fields keep their original search', () => {
  for (const { synthetic, ...opts } of [{ items: ['chess_item_3_16_e_a'] }, { synthetic: true }, { modeId: 'mode_multi_normal' },
    { round: 14 }, { version: 'act3autochess@V3_1' }, { id: '1_10_a' }]) {
    const h = ready(opts);
    if (synthetic) h.b.addBuff(h.u, { key: 'flag', flags: { stun: true }, duration: FIXED_STEP });
    else assert.equal(h.b.applyStatus(h.u, 'stun', { duration: FIXED_STEP }), !opts.items);
    h.step();
    assert.ok(h.u.swing, JSON.stringify(opts));
    h.check();
  }
});

test('the final half step of stun still cancels a pending release before buffs expire', () => {
  for (const id of ['3_22_a', '3_22_b']) for (const steps of [0, 0.5, 1.5, 2.5]) {
    const h = ready({ id, speed: true });
    const { b, u } = h;
    h.step(10);
    assert.equal(b.tickCount, 26);
    assert.equal(u.s.aspd, 160);
    assert.equal(u.swing.at, 27);
    if (steps) assert.ok(b.applyStatus(u, 'stun', { duration: steps * FIXED_STEP }));
    h.step(3);
    assert.equal(u.findBuff('stun'), null);
    assert.deepEqual(h.shots, steps ? [] : [27]);
    if (steps) {
      assert.equal(u.skill.spTotal, u.skill.spCost - 1);
      assert.ok(!u.swing && u.atkCd > 0);
    }
    h.check();
  }
});
