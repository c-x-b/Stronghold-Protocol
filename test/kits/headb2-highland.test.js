import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', active = false, skillIndex = 1, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 12, autoFinish: false, hooks: [],
    flat: { rows: { 11: '##hrrr##rrfrrrrrrrf##' } },
    units: [{ uid: 1, chessId: 'chess_char_5_02_' + grade, skillIndex, row: 10, col: 5, dir: 'RIGHT' }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.atkCd = 999;
  if (active) {
    assert.ok(u.skill.activate('test', { free: true }));
    assert.ok(h.runUntil(() => u.skill.active, 2));
  }
  const spawn = (row, col) => h.spawn('enemy_1046_agent', { pos: [row, col], mods: { speedMul: 0, hpMul: 100, defMul: 0 } });
  const main = spawn(10, 6), target = spawn(11, 7);
  const log = [];
  b.on('statusApplied', c => { if (c.status === 'sluggish' && c.target === target) log.push(['slow', c.duration]); });
  b.on('hit', c => {
    if (c.target !== target) return;
    if (c.dmg.tags.includes('headb2Highland')) log.push(['wave', c.target.hasBuff('sluggish'), c.dmg.amount]);
    else log.push(['attack', c.target.hasBuff('sluggish')]);
  });
  const strike = () => {
    b._buildEnemyIndex();
    assert.ok(b.forceAttack(u, [main]));
  };
  return { ...h, u, main, target, log, strike, spawn };
}

test('both neighboring high tiles slow before their own delayed hit on ordinary and active S2 attacks', () => {
  for (const grade of ['a', 'b']) for (const active of [false, true]) {
    const { b, u, spawn, strike, log, step } = field({ grade, active });
    const flyer = spawn(11, 7);
    flyer.motion = 'FLY';
    const atk = u.s.atk;
    strike();
    assert.deepEqual(log, []);
    step(2);
    assert.deepEqual(log, []);
    step(2);
    assert.deepEqual(log, [['slow', 0.5], ['wave', true, atk * 0.27], ['slow', 0.5], ['wave', true, atk * 0.27]]);
    assert.ok(!flyer.hasBuff('sluggish'));
    assert.equal(b.errorCount, 0);
  }
});

test('lethal aftershock still applies slow, refused slow still allows both damage instances', () => {
  for (const lethal of [false, true]) {
    const { b, u, strike, target, log, step } = field();
    const dmg = u.s.atk * 0.27;
    if (lethal) target.hp = 1;
    else b.on('beforeStatus', c => { if (c.target === target && c.status === 'sluggish') c.cancel = true; });
    strike();
    step(5);
    assert.deepEqual(log, lethal ? [['slow', 0.5], ['wave', true, dmg]] : [['wave', false, dmg], ['wave', false, dmg]]);
    assert.equal(target.alive, !lethal);
    assert.equal(b.errorCount, 0);
  }
});

test('withdrawal or redeployment during the delay cancels the entire pending round', () => {
  for (const redeploy of [true, false]) {
    const { b, u, strike, log, step } = field();
    strike();
    b.retreat(u);
    if (redeploy) assert.ok(b.redeploy(u, { free: true }));
    step(5);
    assert.deepEqual(log, []);
    assert.equal(b.errorCount, 0);
  }
});

test('other loadouts and boards keep the old order', () => {
  for (const opts of [{ round: 14 }, { skillIndex: 0 }, { skillIndex: 2 }, { modeId: 'mode_multi_normal' },
    { version: 'act3autochess@V3_1' }]) {
    const { strike, log, step } = field(opts);
    strike();
    step(5);
    assert.deepEqual(log[0].slice(0, 2), ['wave', false]);
    assert.deepEqual(log[1], ['slow', 0.5]);
  }
});

test('the immediate splash does not apply the later highland effect', () => {
  const { b, u, spawn, strike } = field();
  const neighbor = spawn(10, 6.4);
  const splash = [];
  b.on('hit', c => { if (c.target === neighbor && c.dmg.isSplash && c.source === u) splash.push(neighbor.hasBuff('sluggish')); });
  strike();
  assert.deepEqual(splash, [false]);
  assert.ok(!neighbor.hasBuff('sluggish'));
});
