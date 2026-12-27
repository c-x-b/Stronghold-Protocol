import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { DataSource } from '../../server/sim/simdata.js';
import { makeBattle } from '../helpers/battleHarness.js';

const raw = getVersionData('act3autochess@V3_1_1');
after(() => { setGameData(null); resetData(); });
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, `${a} ≈ ${b}`);

function field({ grade = 'a', skillIndex = 0, version = raw.config.version.id, draws = [0], replacement, ...opts } = {}) {
  setGameData(raw);
  const chessId = 'chess_char_1_17_' + grade;
  const chess = replacement ? { ...raw.chess, [chessId]: { ...raw.chess[chessId], [replacement]: 'char_199_yak' } } : raw.chess;
  const data = new DataSource({ ...raw, chess, config: { ...raw.config, version: { id: version } } });
  const h = makeBattle({ modeId: 'mode_multi_abyss', round: 4, autoFinish: false, data,
    units: [{ uid: 1, chessId, row: 10, col: 4, dir: 'RIGHT', skillIndex }], ...opts });
  const { b } = h, rolls = [], hits = [];
  b.start();
  const u = h.unit(1);
  assert.equal(u.def.charId, 'char_219_meteo');
  if (replacement) assert.ok(u.def[replacement]);
  u.base.atk = 100;
  u.markDirty();
  const enemy = (row = 10) => {
    const e = h.spawn('enemy_1251_lysyta', { pos: [row, 6], mods: { speedMul: 0, hpMul: 500, defMul: 0 } });
    e.atkCd = 999;
    return e;
  };
  b.rng = () => {
    rolls.push(b.tickCount);
    return draws[rolls.length - 1] ?? 0.99;
  };
  b.on('damaged', ({ source, amount, dmg }) => {
    if (source === u) hits.push({ amount, dmg, tick: b.tickCount });
  });
  const launch = () => {
    h.step();
    assert.ok(u.swing);
    h.step(u.swing.wind);
    assert.equal(b.errorCount, 0);
    return b.projectiles.list.find(p => p.source === u);
  };
  return { ...h, enemy, launch, u, hits, rolls };
}

test('the roll adds ATK before final additions and outer multipliers, without changing the panel', () => {
  for (const [mods, expected] of [
    [{}, 160],
    [{ atkPct: 0.5 }, 210],
    [{ atkPct: 0.5, atkFinal: 40, atkMul: 1.2 }, 300],
    [{ atkFlat: 25, atkPct: 0.5, atkPreFinalMul: 1.2, atkFinal: 40, atkMul: 0.8 }, 284],
    [{ atkPct: -1.3 }, 30],
    [{ atkPct: -2, atkFinal: 40 }, 40],
  ]) {
    const { b, u, enemy, launch, step, hits, rolls } = field();
    b.addBuff(u, { key: 'other', mods });
    const panel = u.s.atk;
    enemy();
    assert.ok(launch());
    assert.deepEqual(rolls, [0]);
    assert.equal(u.s.atk, panel);
    step(10);
    assert.equal(hits.length, 1);
    close(hits[0].amount, expected);
    assert.equal(u.s.atk, panel);
    assert.deepEqual(rolls, [0]);
  }
});

test('ordinary and S1 shells share one grade-specific draw across primary and splash targets', () => {
  for (const grade of ['a', 'b']) for (const s1 of [false, true]) for (const draw of [0, 0.2, 0.5]) {
    const { b, u, enemy, launch, step, hits, rolls, invariants } = field({ grade, draws: [draw] });
    enemy();
    enemy(11);
    b.addBuff(u, { key: 'other', mods: { atkPct: 0.5 } });
    if (s1) u.skill.gainSp(u.skill.spCost, 'test');
    assert.ok(launch());
    assert.deepEqual(rolls, [0]);
    assert.equal(hits.length, 0);
    step(10);
    const proc = draw < (grade === 'a' ? 0.15 : 0.3);
    const scale = s1 ? (grade === 'a' ? 1.5 : 1.7) : 1;
    assert.deepEqual(hits.map(h => h.dmg.isSplash), [false, true]);
    assert.equal(hits[0].dmg.attackId, hits[1].dmg.attackId);
    for (const { amount, dmg } of hits) {
      close(amount, (proc ? 210 : 150) * scale);
      assert.equal(dmg.isSkill, s1);
    }
    assert.deepEqual(rolls, [0]);
    assert.equal(b.errorCount, 0);
    invariants();
  }
});

test('the swing roll uses the inclusive single-precision talent threshold', () => {
  for (const [grade, prob] of [['a', 0.15], ['b', 0.3]]) {
    const limit = Math.fround(Math.fround(prob) + Math.fround(1e-5));
    for (const [draw, expected] of [[prob, 160], [prob + 0.000009, 160], [limit + 1e-9, 160], [prob + 0.000011, 100]]) {
      const { enemy, launch, step, hits, rolls } = field({ grade, draws: [draw] });
      enemy();
      launch();
      step(10);
      close(hits[0].amount, expected);
      assert.deepEqual(rolls, [0]);
    }
  }
});

test('idle and cooldown spend nothing, interruption and a lost target consume just the started roll', () => {
  for (const action of ['stun', 'kill', 'inFlight']) {
    const { b, u, enemy, rolls, step, hits } = field({ draws: [0, 0.99] });
    step(4);
    assert.deepEqual(rolls, []);
    const e = enemy();
    u.atkCd = 1;
    step(3);
    assert.deepEqual(rolls, []);
    u.atkCd = 0;
    step();
    assert.ok(u.swing);
    assert.deepEqual(rolls, [7]);
    if (action === 'stun') b.applyStatus(u, 'stun', { duration: 1 });
    else {
      if (action === 'inFlight') step(u.swing.wind);
      b.kill(e);
    }
    step(20);
    assert.deepEqual(hits, []);
    assert.deepEqual(rolls, [7]);
    assert.equal(b.errorCount, 0);
  }
});

test('a later shell can arrive first without borrowing the earlier roll', () => {
  const { b, u, enemy, launch, rolls, step, hits } = field({ draws: [0, 0.99] });
  enemy();
  const earlier = launch();
  earlier.speed = 0;
  u.atkCd = 0;
  const secondStart = b.tickCount;
  step(20);
  assert.deepEqual(rolls, [0, secondStart]);
  assert.equal(hits.length, 1);
  close(hits[0].amount, 100);
  earlier.speed = 30;
  step(4);
  assert.equal(hits.length, 2);
  assert.ok(hits[0].dmg.attackId > hits[1].dmg.attackId);
  close(hits[1].amount, 160);
  assert.deepEqual(rolls, [0, secondStart]);
});

test('in-flight attacks use current ATK within a life and never borrow ATK from a new deployment', () => {
  for (const replaced of [false, true]) for (const draw of [0, 0.99]) {
    const { b, u, enemy, launch, rolls, step, hits } = field({ draws: [draw] });
    enemy();
    assert.ok(launch());
    const life = u._lifeSeq;
    if (replaced) {
      b.retreat(u);
      assert.ok(b.redeploy(u));
      assert.notEqual(u._lifeSeq, life);
      u.atkCd = 999;
    } else {
      assert.ok(b.relocate(u, 11, 4));
      assert.equal(u._lifeSeq, life);
    }
    b.addBuff(u, { key: 'later', mods: { atkPct: 0.5, atkFinal: 40 } });
    step(10);
    assert.equal(hits.length, 1);
    close(hits[0].amount, (draw ? 100 : 160) + (replaced ? 0 : 90));
    assert.deepEqual(rolls, [0]);
  }
});

test('ordinary shots on S2 use the talent, while the separate S2 cast retains its own roll', () => {
  const h = field({ skillIndex: 1 });
  h.enemy();
  h.b.addBuff(h.u, { key: 'other', mods: { atkPct: 0.5 } });
  h.launch();
  h.step(10);
  assert.deepEqual(h.rolls, [0]);
  close(h.hits[0].amount, 210);
  const a = field({ skillIndex: 1 });
  a.enemy();
  a.u.atkCd = 999;
  a.b.addBuff(a.u, { key: 'other', mods: { atkPct: 0.5 } });
  a.step();
  assert.ok(a.u.skill.activate('test', { free: true }));
  a.step(20);
  assert.equal(a.hits.length, 1);
  assert.deepEqual(a.rolls, [a.hits[0].tick]);
  close(a.hits[0].amount, 150 * 2.1 * 1.6);
});

test('other rounds, modes, releases, substitutions and forced attacks retain their hit-time roll', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { kind: 'unite' },
    { version: 'act3autochess@V3_1' }, { replacement: 'standInFor' }, { replacement: 'diyFor' }, { forced: true }]) {
    const { b, u, enemy, launch, rolls, hits, step } = field(opts);
    const e = enemy();
    b.addBuff(u, { key: 'other', mods: { atkPct: 0.5 } });
    if (opts.forced) {
      u.atkCd = 999;
      assert.ok(b.forceAttack(u, [e]));
    } else assert.ok(launch());
    assert.deepEqual(rolls, []);
    step(10);
    assert.equal(hits.length, 1);
    close(hits[0].amount, 240);
    assert.deepEqual(rolls, [hits[0].tick]);
  }
});

test('solo Meteorite adds the talent to other ATK bonuses once for the whole S1 shell', () => {
  for (const modeId of ['mode_single_17', 'mode_single_19']) for (const charged of [false, true]) {
    const { b, u, enemy, launch, step, hits, rolls } = field({ modeId, grade: 'b' });
    enemy();
    enemy(11);
    b.addBuff(u, { key: 'other', mods: { atkPct: 0.3 } });
    if (charged) u.skill.gainSp(u.skill.spCost, 'test');
    assert.ok(launch());
    assert.deepEqual(rolls, [0]);
    step(10);
    assert.deepEqual(hits.map(h => h.dmg.isSplash), [false, true]);
    for (const hit of hits) close(hit.amount, 190 * (charged ? 1.7 : 1));
    close(u.s.atk, 130);
    assert.deepEqual(rolls, [0]);
  }
});

test('solo interruption consumes the swing roll without a hit, outside the season it stays on impact', () => {
  for (const version of [raw.config.version.id, 'act3autochess@V3_1']) {
    const { b, u, step, hits, enemy, rolls } = field({ modeId: 'mode_single_17', version });
    enemy();
    step();
    assert.ok(u.swing);
    b.applyStatus(u, 'stun', { duration: 1 });
    step(20);
    assert.deepEqual(hits, []);
    assert.deepEqual(rolls, version === raw.config.version.id ? [0] : []);
  }
});
