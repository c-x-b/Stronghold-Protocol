import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import brigid from '../../server/sim/content/kits/ops/ver-brigid.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', version = 'act3autochess@V3_1_1', count = 3, skillIndex = 0, ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const h = makeBattle({
    data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, autoFinish: false, hooks: [],
    units: [{ uid: 1, row: 10, col: 3, chessId: 'chess_char_3_15_' + grade, skillIndex }], ...opts,
  });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  const foes = [5, 6.2, 7.4].slice(0, count).map(col =>
    h.spawn('enemy_1046_agent', { pos: [10, col], mods: { hpMul: 1000, speedMul: 0 } }));
  const speeds = [], hits = [], catches = [], throws = [];
  const add = b.addProjectile.bind(b);
  b.addProjectile = p => {
    if (p.source === u) speeds.push(p.speed);
    return add(p);
  };
  b.on('attack', ({ attacker, isSkill }) => { if (attacker === u) throws.push([b.tickCount, isSkill]); });
  b.on('damaged', ({ source, target }) => { if (source === u) hits.push([b.tickCount, foes.indexOf(target)]); });
  b.on('boomerangCaught', ({ unit }) => { if (unit === u) catches.push(b.tickCount); });
  u.skill.gainSp(1000);
  return { ...h, u, foes, speeds, hits, catches, throws,
    check() { assert.equal(b.errorCount, 0); h.invariants(); } };
}

test('S1 slows only the bounces and holds the weapon until the original-speed return', () => {
  for (const grade of ['a', 'b']) {
    const { u, step, speeds, hits, catches, throws, check } = field({ grade });
    const extra = grade === 'b';
    const caught = extra ? 61 : 65;
    step(caught);
    assert.deepEqual(speeds, extra ? [15, 6, 6, 6, 3.75] : [15, 6, 6, 3.75]);
    const expected = [[17, 0], [23, 1], [29, 2]];
    if (extra) expected.push([35, 1]);
    assert.deepEqual(hits, expected);
    assert.deepEqual(throws, [[13, true]]);
    assert.deepEqual(catches, []);
    assert.equal(u.trait.boomerangsOut, 1);
    step();
    assert.deepEqual(catches, [caught]);
    assert.equal(u.trait.boomerangsOut, 0);
    step(13);
    assert.equal(throws.length, 1);
    step();
    assert.deepEqual(throws[1], [caught + 14, false]);
    assert.equal(speeds.at(-1), 15);
    check();
  }
});

test('S1 returns directly without a second target and preserves the existing repeat rule', () => {
  for (const count of [1, 2]) {
    const { step, speeds, hits, catches, check } = field({ count });
    step(count === 1 ? 34 : 46);
    assert.deepEqual(speeds, count === 1 ? [15, 3.75] : [15, 6, 6, 3.75]);
    assert.deepEqual(hits, count === 1 ? [[17, 0]] : [[17, 0], [23, 1], [29, 0]]);
    assert.deepEqual(catches, [count === 1 ? 33 : 45]);
    check();
  }
});

test('first reach, even with a lost target, changes the speed for the remaining legs', () => {
  const { b, foes, step, speeds, hits, check } = field();
  step(14);
  b.kill(foes[0]);
  step(16);
  assert.deepEqual(speeds, [15, 6, 6, 3.75]);
  assert.deepEqual(hits, [[23, 1], [29, 2]]);
  check();
});

test('redeployment during a bounce never chains or catches the old weapon on the new life', () => {
  const { b, u, step, speeds, catches, check } = field();
  step(18);
  b.retreat(u);
  assert.ok(b.redeploy(u, { free: true }));
  u.atkCd = 90;
  step(55);
  assert.deepEqual(speeds, [15, 6]);
  assert.deepEqual(catches, []);
  assert.equal(u.trait.boomerangsOut, 0);
  check();
});

test('other fields and substitute kits retain the old S1 speed', () => {
  for (const opts of [{ round: 14 }, { kind: 'unite' }, { modeId: 'mode_multi_normal' },
    { version: 'act3autochess@V3_1' }, { version: 'act3autochess@V3_1_2' }]) {
    const { step, speeds, check } = field(opts);
    step(30);
    assert.deepEqual(speeds, [15, 15, 15, 3.75]);
    check();
  }
  const { b, u, foes, speeds, check } = field();
  for (const prop of ['standInFor', 'diyFor']) {
    const def = { ...u.def, [prop]: 'another_operator' };
    const kit = brigid.char_4177_brigid({}, u.def.raw, def);
    const target = foes[0];
    kit.skills.skchr_brigid_1.attack.boomerangOnward({
      battle: b, unit: u, profile: u.profile, target, x: target.x, y: target.y, home: () => true,
    });
  }
  assert.deepEqual(speeds, [15, 15]);
  check();
});

test('S2 still uses its own single outbound throw and delayed return', () => {
  const { u, step, speeds, check } = field({ skillIndex: 1 });
  u.atkCd = 90;
  step(70);
  assert.deepEqual(speeds, [15, 3.75]);
  check();
});
