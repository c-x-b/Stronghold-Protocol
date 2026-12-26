import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ version = 'act3autochess@V3_1_1', mode = 2, gold = false, dir = 'RIGHT', aspd, ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const chessId = gold ? 'chess_char_1_07_b' : 'chess_char_1_07_a';
  const h = makeBattle({ data: new DataSource(data), modeId: 'mode_multi_abyss', round: 8, autoFinish: false,
    units: [{ uid: 1, chessId, skillIndex: mode === 1 ? 0 : 1, row: 10, col: 5, dir }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.skill.opReadyAt = Infinity;
  u.skill.setSpTotal(0);
  if (aspd) b.addBuff(u, { key: 'speed', mods: { aspd: aspd - u.s.aspd } });
  if (mode) assert.ok(u.skill.activate('test', { free: true }));
  const attacks = [], hits = [], releases = [];
  const add = b.addProjectile.bind(b);
  b.addProjectile = shot => {
    if (shot.source === u) releases.push([b.tickCount, shot.target.id, shot.speed]);
    return add(shot);
  };
  b.on('attack', ({ attacker, isSkill }) => {
    if (attacker === u) attacks.push([b.tickCount, isSkill]);
  });
  b.on('damaged', ({ source, target, dmg }) => {
    if (source === u) hits.push([b.tickCount, target.id, dmg.attackId]);
  });
  const enemy = (col = dir === 'RIGHT' ? 8 : 2) => h.spawn('enemy_1046_agent', { pos: [10, col], mods: { speedMul: 0, hpMul: 100 } });
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, u, enemy, attacks, hits, releases, check };
}

test('S2 follows baked events in both directions at the speed chosen at swing start', () => {
  for (const [aspd, frames] of [[100, [3, 8, 13]], [106, [2, 7, 12]], [150, [2, 5, 9]], [600, [1, 2, 3]]]) {
    for (const dir of ['RIGHT', 'LEFT']) {
      const { b, u, enemy, step, releases, attacks, check } = field({ dir, aspd });
      const e = enemy();
      step(7); // S2 lead, then swing start at t6
      assert.equal(u.s.aspd, aspd);
      if (aspd === 100) b.addBuff(u, { key: 'mid', mods: { aspd: 50 } });
      step(frames[2]);
      assert.deepEqual(releases, frames.map(n => [6 + n, e.id, 15]));
      assert.deepEqual(attacks, [[6 + frames[0], true]]);
      assert.equal(u.stats.attacks, 1);
      assert.equal(u.skill.sp, 0);
      check();
    }
  }
});

test('the three arrows share one attack id and the original single talent draw per target', () => {
  const { u, enemy, step, hits, attacks, check } = field({ gold: true });
  const e = enemy();
  const mul = u.profile.dmgMul;
  let draws = 0;
  u.profile.dmgMul = (...args) => { draws++; return mul(...args); };
  step(27);
  assert.equal(draws, 1);
  assert.equal(attacks.length, 1);
  assert.equal(hits.length, 3);
  const [a, b, c] = hits;
  assert.ok(a[0] < b[0] && b[0] < c[0]);
  assert.ok(a[2] > 0);
  for (const [, id, attack] of hits) assert.deepEqual([id, attack], [e.id, a[2]]);
  check();
});

test('later events follow the original handle out of range, without acquiring a higher-priority flyer or replacement', () => {
  for (const loss of ['none', 'dead', 'replacement', 'hidden']) {
    const { b, enemy, step, releases, check } = field({ aspd: 100 });
    const original = enemy();
    step(10);
    const flyer = enemy(6);
    flyer.motion = 'FLY';
    if (loss === 'dead') b.kill(original);
    else if (loss === 'replacement') original.deploySeq++;
    else if (loss === 'hidden') b.addBuff(original, { key: 'hidden', flags: { untargetable: true } });
    else original.x = 11;
    step(10);
    const expected = loss === 'none' ? [9, 14, 19] : [9];
    assert.deepEqual(releases, expected.map(t => [t, original.id, 15]));
    check();
  }
});

test('a cut before a release drops only pending arrows, including same-frame detachment', () => {
  for (const action of ['stun', 'end', 'retreat']) {
    const { b, u, enemy, step, hits, releases, check } = field({ aspd: 100 });
    enemy();
    const when = action === 'retreat' ? 10 : 19;
    step(when);
    if (action === 'retreat') b.retreat(u);
    else if (action === 'end') u.skill.end('test');
    else b.applyStatus(u, 'stun', { duration: 1 });
    step(27 - when);
    const expected = action === 'retreat' ? 1 : 2;
    assert.equal(releases.length, expected);
    assert.equal(hits.length, expected);
    check();
  }
});

test('S1 and legacy S2 keep their single release and existing hit counts', () => {
  for (const [opts, count] of [[{ mode: 1 }, 2], [{ round: 14 }, 3]]) {
    const { enemy, step, hits, releases, check } = field(opts);
    enemy();
    step(26);
    assert.equal(releases.length, 1);
    assert.equal(hits.length, count);
    check();
  }
});

test('missing or late additional events never hold the next attack open', () => {
  const { u, enemy, step, attacks, releases, check } = field({ aspd: 100 });
  const e = enemy();
  u.skill.spec.attack = { ...u.skill.spec.attack, followupEvents: [undefined, 1.1] };
  step(40);
  assert.deepEqual(releases, [[9, e.id, 15], [39, e.id, 15]]);
  assert.deepEqual(attacks, [[9, true], [39, true]]);
  check();
});
