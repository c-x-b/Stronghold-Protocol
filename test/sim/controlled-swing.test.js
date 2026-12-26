import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { FIXED_STEP } from '../../server/sim/constants.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

const current = 'act3autochess@V3_1_1';
const statuses = ['stun', 'freeze'];

function field({ id = '3_22_a', version = current, items = [], skillIndex = 0, tile = 4, beforeTarget, ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const h = makeBattle({
    data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 6, stageId: 'act3autochess_m02',
    units: [{ uid: 1, chessId: 'chess_char_' + id, row: 10, col: 3, skillIndex, items, dir: 'RIGHT' }],
    autoFinish: false, hooks: [], ...opts,
  });
  const { b } = h;
  b.start();
  const u = h.unit(1), attacks = [], gains = [], hits = [], releases = [];
  b.on('attack', ({ attacker }) => { if (attacker === u) attacks.push(b.tickCount); });
  b.on('spGain', ({ unit, reason }) => { if (unit === u && reason === 'attack') gains.push(b.tickCount); });
  b.on('damaged', ({ source }) => { if (source === u) hits.push(b.tickCount); });
  b.on('unblocked', () => releases.push(b.tickCount));
  h.step(9);
  beforeTarget?.(h);
  const target = h.spawn('enemy_1046_agent', { pos: [10, tile], mods: { atkMul: 0, speedMul: 0, hpMul: 100 } });
  h.step();
  const swing = u.swing;
  assert.ok(swing);
  const until = tick => h.step(tick - b.tickCount);
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, u, target, swing, until, check, attacks, gains, hits, releases };
}

test('control sampled before removal cancels the old ordinary attack without resetting its cooldown', () => {
  for (const grade of ['a', 'b']) for (const status of statuses) for (const offset of [-1, 0]) {
    const h = field({ id: '3_22_' + grade });
    const { b, u, swing } = h;
    h.until(swing.at + offset);
    const remaining = u.atkCd;
    assert.ok(b.applyStatus(u, status, { duration: FIXED_STEP }));
    h.step();
    assert.equal(u.findBuff(status), null);
    assert.equal(u.swing, null);
    assert.ok(Math.abs(u.atkCd - (remaining - FIXED_STEP)) < 1e-8);
    h.step(2);
    assert.deepEqual(h.attacks, []);
    assert.deepEqual(h.gains, []);
    assert.equal(b.projectiles.list.length, 0);
    h.check();
  }
});

test('a ready operator exits control before starting a full swing, including after resistance', () => {
  for (const status of statuses) for (const resist of [false, true]) {
    const h = field();
    const { b, u, swing } = h;
    h.until(swing.at);
    u.atkCd = 0;
    if (resist) b.applyStatus(u, 'resist', { duration: 1, value: 0.5 });
    assert.ok(b.applyStatus(u, status, { duration: FIXED_STEP * 2 }));
    h.step(resist ? 1 : 2);
    assert.equal(u.findBuff(status), null);
    assert.equal(u.swing, null);
    h.step();
    assert.equal(u.swing, null);
    const restart = b.tickCount;
    h.step();
    assert.equal(u.swing.at, restart + swing.wind);
    h.until(u.swing.at + 1);
    assert.deepEqual(h.attacks, [restart + swing.wind]);
    h.check();
  }
});

test('stun releases a melee block once and freeze leaves it in place', () => {
  for (const status of statuses) {
    const h = field({ id: '1_02_a', tile: 3 });
    h.until(h.swing.at);
    assert.equal(h.target.blockedBy, h.u);
    assert.ok(h.b.applyStatus(h.u, status, { duration: FIXED_STEP }));
    assert.equal(h.target.blockedBy, status === 'stun' ? null : h.u);
    h.step();
    assert.deepEqual(h.releases, status === 'stun' ? [h.swing.at] : []);
    assert.deepEqual(h.attacks, []);
    assert.equal(h.u.alive, true);
    h.check();
  }
});

test('an immune or removed status cannot interrupt, and a released bolt is independent', () => {
  for (const status of statuses) for (const state of ['immune', 'cleansed', 'released']) {
    const h = field({ items: state === 'immune' ? ['chess_item_3_16_e_a'] : [] });
    const { b, u, swing } = h;
    h.until(swing.at + (state === 'released' ? 1 : 0));
    assert.equal(b.applyStatus(u, status, { duration: 1 }), state !== 'immune');
    if (state === 'cleansed') b.removeBuff(u, status);
    h.step(4);
    assert.deepEqual(h.attacks, [swing.at]);
    assert.deepEqual(h.gains, [swing.at]);
    assert.ok(h.hits.length > 0);
    h.check();
  }
});

test('a control ending inside the object update cannot gate a new deployment', () => {
  const h = field();
  const { b, u } = h;
  h.until(h.swing.at);
  const life = u._lifeSeq;
  b.applyStatus(u, 'stun', { duration: FIXED_STEP });
  b.addBuff(u, { key: 'replace', duration: FIXED_STEP, onExpire: () => {
    b.retreat(u);
    assert.ok(b.redeploy(u));
  } });
  h.step();
  assert.notEqual(u._lifeSeq, life);
  assert.deepEqual(h.attacks, []);
  assert.equal(u.swing.seq, u.deploySeq);
  h.check();
});

test('other fields, automatic skills and statuses with a shared flag keep their attack path', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' },
    { id: '1_10_a' }, { id: '3_22_a', flag: true }]) {
    const h = field(opts);
    h.until(h.swing.at);
    if (opts.flag) h.b.addBuff(h.u, { key: 'synthetic', flags: { stun: true }, duration: FIXED_STEP });
    else h.b.applyStatus(h.u, 'stun', { duration: FIXED_STEP });
    h.step();
    assert.deepEqual(h.attacks, [h.swing.at]);
    h.check();
  }
});

test('the ordinary cooldown continues during control, even if it finishes before release', () => {
  for (const status of statuses) for (const duration of [2, 5, 47]) {
    const h = field();
    h.until(h.swing.at);
    const { u, b } = h;
    const remaining = u.atkCd;
    assert.ok(b.applyStatus(u, status, { duration: duration * FIXED_STEP }));
    h.step(duration);
    assert.ok(Math.abs(u.atkCd - Math.max(0, remaining - duration * FIXED_STEP)) < 1e-8);
    assert.equal(u.swing, null);
    const restart = Math.max(10 + Math.round(u.s.interval / b.dt), b.tickCount + 1);
    h.until(restart);
    assert.equal(u.swing, null);
    h.step();
    assert.equal(u.swing.at, restart + h.swing.wind);
    h.check();
  }
});

test('only the regular manual loadouts with plain event-driven attacks take this interrupt', () => {
  const raw = getVersionData(current);
  const ids = ['1_02', '1_03', '1_10', '2_01', '2_09', '3_09', '3_22', '4_09', '6_02', '6_09', '6_10'];
  for (const id of ids) for (const grade of ['a', 'b']) {
    const piece = id + '_' + grade;
    for (const skill of raw.chess['chess_char_' + piece].skills) {
      const h = field({ id: piece, skillIndex: skill.index });
      h.until(h.swing.at);
      assert.ok(h.b.applyStatus(h.u, 'freeze', { duration: FIXED_STEP }));
      h.step();
      assert.deepEqual(h.attacks, skill.skillType === 'MANUAL' ? [] : [h.swing.at]);
      h.check();
    }
  }
});

test('the current skill mode and other attack clips do not inherit the ordinary interrupt', () => {
  const h = field({ id: '3_22_a' });
  h.u.skill.gainSp(h.u.skill.spCost, 'test');
  assert.ok(h.u.skill.activate('test'));
  assert.ok(h.runUntil(() => h.u.swing?.prof?.isSkill, 2));
  const due = h.u.swing.at;
  h.until(due);
  assert.ok(h.b.applyStatus(h.u, 'freeze', { duration: FIXED_STEP }));
  h.step();
  assert.deepEqual(h.attacks, [due]);
  h.check();

  const alternate = field({ id: '6_07_a' });
  alternate.until(alternate.swing.at);
  assert.ok(alternate.b.applyStatus(alternate.u, 'freeze', { duration: FIXED_STEP }));
  alternate.step();
  assert.deepEqual(alternate.attacks, [alternate.swing.at]);
  alternate.check();
});

test('a status removed by another buff after the state update still cancels the old swing', () => {
  const h = field();
  h.until(h.swing.at);
  h.b.addBuff(h.u, { key: 'cleanse', duration: FIXED_STEP, onExpire: () => h.b.removeBuff(h.u, 'freeze') });
  assert.ok(h.b.applyStatus(h.u, 'freeze', { duration: 1 }));
  h.step();
  assert.equal(h.u.canAct, true);
  assert.equal(h.u.swing, null);
  assert.deepEqual(h.attacks, []);
  h.check();
});

test('an Icefield caster death freezes a pending attack through the last control update', () => {
  const h = field({ beforeTarget({ b, spawn, step }) {
    const caster = spawn('enemy_1191_krgrg', { pos: [10, 3], mods: { atkMul: 0.1 } });
    b.kill(caster);
    step(30);
  } });
  // A single delayed blast supplies the second Cold during the windup.
  h.step(5);
  assert.equal(h.u.swing, h.swing);
  assert.ok(!h.u.hasBuff('freeze'));
  h.b.applyStatus(h.u, 'cold', { duration: 3 });
  h.step();
  assert.ok(h.u.hasBuff('freeze'));
  assert.ok(h.runUntil(() => !h.u.hasBuff('freeze'), 6));
  assert.deepEqual(h.attacks, []);
  assert.equal(h.u.atkCd, 0);
  assert.equal(h.u.swing, null);
  h.step();
  assert.equal(h.u.swing, null);
  const restart = h.b.tickCount;
  h.step();
  assert.equal(h.u.swing.at, restart + h.swing.wind);
  h.check();
});

test('renewed control defers the return to idle, while combined states retain their previous path', () => {
  for (const status of statuses) {
    const h = field();
    h.until(h.swing.at);
    h.u.atkCd = 0;
    for (let i = 0; i < 2; i++) {
      assert.ok(h.b.applyStatus(h.u, status, { duration: FIXED_STEP }));
      h.step();
      assert.equal(h.u.swing, null);
    }
    h.step();
    assert.equal(h.u.swing, null);
    h.step();
    assert.equal(h.u.swing.at, h.swing.at + 3 + h.swing.wind);
    h.check();
  }
  const combined = field();
  combined.until(combined.swing.at);
  for (const key of statuses) assert.ok(combined.b.applyStatus(combined.u, key, { duration: FIXED_STEP }));
  combined.step();
  assert.deepEqual(combined.attacks, [combined.swing.at]);
  combined.check();
});
