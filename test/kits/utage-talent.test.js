import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { allyWindup } from '../../server/sim/ai.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

const data = getVersionData('act3autochess@V3_1_1');
after(() => { setGameData(null); resetData(); });

function field({ gold = false, before = 9, round = 5, piece, ...opts } = {}) {
  setGameData(data);
  const earlier = Array.from({ length: before }, (_, i) => ({
    uid: i + 2, chessId: 'chess_char_1_02_a', row: 9 + i % 4, col: 2 + Math.floor(i / 4),
  }));
  const h = makeBattle({
    modeId: 'mode_multi_abyss', round, autoFinish: false, data: new DataSource(data), hooks: [],
    units: [{ uid: 1, chessId: gold ? 'chess_char_2_16_b' : 'chess_char_2_16_a', row: 10, col: 8, ...piece }, ...earlier],
    enemies: [],
    ...opts,
  });
  h.b.start();
  const u = h.unit(1);
  return { ...h, u, sk: u.skill, finish() { h.invariants(); assert.equal(h.b.errorCount, 0); } };
}

const near = (v, expected) => assert.ok(Math.abs(v - expected) < 1e-6, v + ' != ' + expected);
const halfSpeed = gold => gold ? 171.428571 : 162.5;
const hurt = (b, u, amount) => b.dealDamage({ source: null, target: u, amount, type: 'true' });
const recover = (b, u, amount) => b.heal({ source: u, target: u, amount, mode: 'regen' });
const contact = h => h.spawn('enemy_1046_agent', { pos: [10, 8], mods: { speedMul: 0, hpMul: 100, atkMul: 0 } });

test('the root ASPD talent waits one quarter second and keeps its overshoot on either skill', () => {
  for (const gold of [false, true]) for (const skillIndex of [0, 1]) {
    // Round one unlocks on update 64, exactly 16 four-step waits after the first placement.
    const { b, u, step, finish } = field({ gold, round: 1, before: 16, piece: { skillIndex } });
    assert.equal(u._openingBlock.updates, 0);
    hurt(b, u, u.hp / 4);
    const speeds = gold ? [135.714286, 132.578703, 136.75948] : [131.25, 127.620499, 132.459834];
    for (let n = 1; n <= 23; n++) {
      if (n === 9) recover(b, u, 75);
      if (n === 16) hurt(b, u, 100);
      step();
      near(u.s.aspd, n < 8 ? 100 : n < 15 ? speeds[0] : n < 23 ? speeds[1] : speeds[2]);
    }
    finish();
  }
});

test('Locate does not reset the talent or refresh ASPD on payment', () => {
  for (const gold of [false, true]) {
    for (const [round, before, a] of [[1, 7, 29], [3, 8, 30], [5, 9, 31], [2, 7, 32], [2, 6, 37], [4, 7, 38], [6, 0, 79], [13, 0, 100]]) {
      const { u, step, finish } = field({ gold, round, before });
      assert.equal(u._openingBlock.updates, a);
      if (a < 38) {
        step(37 - a);
        assert.equal(u.hp, u.s.maxHp / 2);
        assert.equal(u.s.aspd, 100);
        step();
      }
      near(u.s.aspd, halfSpeed(gold));
      finish();
    }
  }
});

test('HP before a trigger counts on that step, even a small change, and the bonus is capped', () => {
  for (const gold of [false, true]) {
    const { b, u, step, finish } = field({ gold });
    step(6); // n=37
    hurt(b, u, 1);
    step();
    near(u.s.aspd, gold ? 171.470379 : 162.548393);
    recover(b, u, 1);
    step(6);
    near(u.s.aspd, gold ? 171.470379 : 162.548393);
    step(); // n=45
    near(u.s.aspd, halfSpeed(gold));
    hurt(b, u, u.hp - 10);
    step(8);
    assert.equal(u.s.aspd, gold ? 200 : 175);
    recover(b, u, u.s.maxHp);
    step(7);
    assert.equal(u.s.aspd, 100);
    finish();
  }
});

test('sampling precedes natural regeneration and later damage in the same update', () => {
  for (const source of ['regen', 'damage']) {
    const { b, u, step, finish } = field();
    step(6);
    const log = [];
    b.on('hpChanged', ({ target }) => { if (target === u) log.push(target.s.aspd); });
    if (source === 'regen') b.addBuff(u, { key: 'test', mods: { hpRegen: 90 } });
    else b.on('tick', () => hurt(b, u, 120), { once: true });
    step(); // n=38
    assert.deepEqual(log, [162.5]);
    b.removeBuff(u, 'test');
    const hp = source === 'regen' ? 1294.5 : 1171.5;
    assert.equal(u.hp, hp);
    step(6);
    assert.equal(u.s.aspd, 162.5);
    step(); // n=45
    near(u.s.aspd, 100 + 75 * (1 - hp / 2583) / 0.6);
    finish();
  }
});

test('a swing started before or on the trigger keeps its original wind-up', () => {
  for (const gold of [false, true]) for (const n of [37, 38, 39]) {
    const h = field({ gold });
    const { b, u, step, finish } = h;
    const oldWind = allyWindup(b, u);
    step(n - 32);
    contact(h);
    step();
    const swing = u.swing;
    if (n < 38) step();
    near(u.s.aspd, halfSpeed(gold));
    const newWind = allyWindup(b, u);
    assert.ok(oldWind > newWind);
    assert.equal(u.swing, swing);
    assert.equal(swing.wind, n <= 38 ? oldWind : newWind);
    finish();
  }
});

test('Musha recovery on a trigger step enters the next sample', () => {
  for (const gold of [false, true]) {
    const h = field({ gold });
    const { b, u, step, finish } = h;
    step(7); // n=38
    const wind = allyWindup(b, u);
    step(53 - 38 - wind - 1);
    contact(h);
    step();
    assert.equal(u.swing.at, 53 - 32);
    step(wind);
    assert.equal(u.hp, gold ? 1778.5 : 1341.5);
    near(u.s.aspd, halfSpeed(gold));
    step(6);
    near(u.s.aspd, halfSpeed(gold));
    step();
    near(u.s.aspd, gold ? 168.502028 : 160.080333);
    finish();
  }
});

test('the 42nd refresh carries the fixed-step remainder past update 315', () => {
  const { b, u, step, finish } = field({ round: 6, before: 0 });
  step(313 - 79);
  hurt(b, u, 100);
  step(2);
  near(u.s.aspd, 162.5);
  step(); // n=316
  near(u.s.aspd, 162.5 + 125 * 100 / 2583);
  recover(b, u, 20);
  step(6);
  near(u.s.aspd, 162.5 + 125 * 100 / 2583);
  step();
  near(u.s.aspd, 162.5 + 125 * 80 / 2583);
  finish();
});

test('movement, ordinary control and stopping the skill leave the talent clock running', () => {
  for (const action of ['moveRedeploy', 'relocate', 'stop', 'stun', 'freeze']) {
    const { b, u, sk, step, finish } = field();
    step(6);
    if (action === 'stop') sk.stop();
    else if (action === 'stun' || action === 'freeze') assert.ok(b.applyStatus(u, action, { duration: 0.5, force: true }));
    else assert.ok(b[action](u, 11, 8));
    step();
    near(u.s.aspd, 162.5);
    finish();
  }
});

test('natural expiry keeps the original phase across the switch to physical attacks', () => {
  const { b, u, sk, step, finish } = field({ round: 6, before: 0 });
  step(372);
  assert.ok(sk.active);
  hurt(b, u, 100);
  step(); // n=452, next sample at n=458
  assert.equal(sk.active, false);
  step(5);
  near(u.s.aspd, 162.5);
  step();
  near(u.s.aspd, 162.5 + 125 * 100 / 2583);
  finish();
});

test('a fresh life cancels the opening clock, even on the sample step', () => {
  for (const action of ['retreat', 'kill']) {
    const { b, u, step, finish } = field();
    step(6);
    b[action](u);
    assert.ok(b.redeploy(u));
    hurt(b, u, 100);
    step();
    near(u.s.aspd, 162.5 + 125 * 100 / 2583);
    recover(b, u, 100);
    step();
    near(u.s.aspd, 162.5);
    finish();
  }
});

test('other versions, non-regular fields and bench entrants keep the existing tick listener', () => {
  const old = new DataSource({ ...data, config: { ...data.config, version: { ...data.config.version, id: 'act3autochess@V3_1' } } });
  for (const opts of [{ data: old }, { modeId: 'mode_multi_normal' }, { round: 14 }, { kind: 'unite' }, { piece: { commandReserveFor: 2 } }]) {
    const { b, u, step, finish } = field({ before: 0, ...opts });
    if (opts.piece) {
      u.deferDeploy = false;
      assert.ok(b.redeploy(u, { free: true }));
    }
    assert.equal(u.s.aspd, 100);
    step();
    near(u.s.aspd, 162.5);
    hurt(b, u, 1);
    step();
    near(u.s.aspd, 162.5);
    finish();
  }
});

test('stopping in the Locate callback still advances the root talent on that step', () => {
  for (const [round, before] of [[1, 7], [5, 9]]) {
    const { u, sk, step, finish } = field({ round, before, setup(b) {
      b.on('skillStart', ({ unit }) => {
        if (unit.uid === 1) {
          hurt(b, unit, 120);
          unit.skill.stop();
        }
      });
    } });
    step(37 - u._openingBlock.updates);
    assert.equal(sk.active, false);
    assert.equal(u.hp, 2463);
    assert.equal(u.s.aspd, 100);
    step();
    near(u.s.aspd, 100 + 125 * 120 / 2583);
    finish();
  }
});

test('a later enemy strike on the trigger step changes the following sample', () => {
  const h = field({ round: 6, before: 0 });
  const { u, step, finish } = h;
  step(219);
  h.spawn('enemy_1046_agent', { pos: [10, 8], mods: { speedMul: 0, hpMul: 100 } });
  step(17); // n=315, after the first Musha recovery
  const before = u.hp;
  step(); // n=316, an incoming strike follows the sample
  assert.ok(u.hp < before);
  near(u.s.aspd, 100 + 125 * (1 - before / u.s.maxHp));
  step(6);
  near(u.s.aspd, 100 + 125 * (1 - before / u.s.maxHp));
  step();
  near(u.s.aspd, 100 + 125 * (1 - u.hpRatio));
  finish();
});
