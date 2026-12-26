import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { allyWindup, effectiveProfile } from '../../server/sim/ai.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import brigid from '../../server/sim/content/kits/ops/ver-brigid.js';
import { makeBattle } from '../helpers/battleHarness.js';

const dt = 143165440 / 2 ** 32;
after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', version = 'act3autochess@V3_1_1', skillIndex = 1, cooldown = 90, ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const h = makeBattle({
    data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 6, autoFinish: false, hooks: [],
    units: [{ uid: 1, row: 10, col: 3, chessId: 'chess_char_3_15_' + grade, skillIndex }], ...opts,
  });
  const { b } = h;
  b.start();
  const u = h.unit(1), sk = u.skill;
  const target = h.spawn('enemy_1046_agent', { pos: [10, 5], mods: { hpMul: 1000, speedMul: 0 } });
  const throws = [], catches = [], cuts = [], slows = [], ends = [];
  b.on('attack', ({ attacker, isSkill }) => { if (attacker === u) throws.push([b.tickCount, isSkill]); });
  b.on('boomerangCaught', ({ unit, isSkill }) => { if (unit === u) catches.push([b.tickCount, isSkill]); });
  b.on('damaged', ({ dmg }) => { if (dmg.tags?.includes('brigid:cut')) cuts.push(b.tickCount); });
  b.on('statusApplied', ({ status, duration }) => { if (status === 'sluggish') slows.push([b.tickCount, duration]); });
  b.on('skillEnd', ({ reason }) => ends.push([b.tickCount, reason]));
  u.atkCd = cooldown;
  sk.gainSp(1000);
  const mode = () => [u.s.atk, allyWindup(b, u), !!effectiveProfile(u).boomerangOnward];
  return { ...h, u, sk, target, throws, catches, cuts, slows, ends, mode,
    clean() { assert.equal(b.errorCount, 0); h.invariants(); } };
}

test('Brigid S2 waits for attachment before changing ATK, wind-up and the boomerang profile', () => {
  for (const [grade, base, boosted] of [['a', 518, 621.6], ['b', 627, 846.45]]) {
    const { b, u, sk, step, mode, ends, clean } = field({ grade });
    step(21);
    assert.equal(sk.active, false);
    const normal = [base, 13, false], active = [boosted, 11, true];
    assert.deepEqual(mode(), normal);
    step(); // c = 21, paid
    assert.equal(sk.active, true);
    assert.equal(sk.spTotal, 0);
    assert.equal(sk.attackOverride(), null);
    assert.deepEqual(mode(), normal);
    const seen = [];
    b.projectiles.add({ from: u, to: u, speed: 0, onHit: () => seen.push(mode()) });
    step(); // c + 1, projectile pass before attachment
    assert.deepEqual(seen, [normal]);
    assert.deepEqual(mode(), active);
    assert.equal(sk.timeLeft, 25);
    step();
    assert.equal(sk.timeLeft, 25 - dt);
    step(749); // E - 1, 750 debits
    assert.equal(sk.timeLeft * 2 ** 32, 102400);
    assert.deepEqual(mode(), active);
    assert.deepEqual(ends, []);
    step(); // E
    assert.deepEqual(ends, [[773, 'duration']]);
    assert.deepEqual(mode(), normal);
    step();
    assert.deepEqual(mode(), normal);
    assert.equal(ends.length, 1);
    clean();
  }
});

test('an ordinary throw released before attachment keeps the only boomerang until caught', () => {
  for (const grade of ['a', 'b']) {
    const { u, step, throws, catches, slows, cuts, clean } = field({ grade, cooldown: 10 / 30 });
    step(22);
    assert.equal(u.swing.at, 22);
    step();
    assert.deepEqual(throws, [[22, false]]);
    assert.equal(u.trait.boomerangsOut, 1);
    assert.equal(u.atkCd, 0);
    step(19);
    assert.deepEqual([catches, cuts, slows], [[], [], []]);
    assert.equal(u.swing, null);
    step();
    assert.deepEqual(catches, [[42, false]]);
    assert.equal(u.trait.boomerangsOut, 0);
    step(12);
    assert.deepEqual(throws, [[22, false], [54, true]]);
    step(49);
    assert.deepEqual(catches, [[42, false], [103, true]]);
    assert.deepEqual(slows, [[58, 1]]);
    assert.equal(cuts.length, 4);
    assert.equal(u.trait.boomerangsOut, 0);
    clean();
  }
});

test('expiry cancels an unissued skill throw but leaves the in-flight profile and catch intact', () => {
  for (const end of [33, 34, 35]) {
    const { u, sk, step, throws, catches, cuts, slows, ends, clean } = field();
    step(23);
    sk.timeLeft = (end - 22) * dt;
    step();
    assert.equal(u.swing.at, 34);
    step(12);
    assert.deepEqual(ends, [[end, 'duration']]);
    assert.deepEqual(throws, end === 35 ? [[34, true]] : []);
    if (end === 35) {
      assert.equal(u.trait.boomerangsOut, 1);
      step(48);
      assert.deepEqual(slows, [[38, 1]]);
      assert.equal(cuts.length, 4);
      assert.deepEqual(catches, [[83, true]]);
      assert.equal(throws.length, 1);
      assert.equal(u.trait.boomerangsOut, 0);
    }
    clean();
  }
});

test('a lost target permits one empty return and no cuts or slow', () => {
  const { b, target, u, step, throws, catches, cuts, slows, clean } = field({ cooldown: 11 / 30 });
  step(22);
  assert.equal(u.swing.at, 23);
  step();
  assert.equal(u.swing, null);
  step(12);
  assert.deepEqual(throws, [[34, true]]);
  b.kill(target);
  step(60);
  assert.deepEqual(catches, [[83, true]]);
  assert.equal(u.trait.boomerangsOut, 0);
  assert.deepEqual([cuts, slows], [[], []]);
  clean();
});

test('stopping or withdrawing before attachment cancels the old switch, even on immediate redeploy', () => {
  for (const retreat of [false, true]) {
    const { b, u, sk, step, mode, clean } = field();
    step(22);
    if (retreat) {
      b.retreat(u);
      assert.ok(b.redeploy(u));
    } else sk.stop();
    step(2);
    assert.deepEqual(mode(), [518, 13, false]);
    assert.equal(sk.active, false);
    assert.equal(u.trait.boomerangsOut, 0);
    clean();
  }
});

test('only the original board operator on S2 uses the delayed mode in regular rounds', () => {
  const s1 = field({ skillIndex: 0 });
  assert.equal(s1.sk.id, 'skchr_brigid_1');
  assert.ok(!s1.sk.spec.switchAttackMode);
  s1.clean();
  // The preset has no selectable substitute. Check the factory guard directly.
  const { u, clean } = field();
  const def = { ...u.def, standInFor: 'another_operator' };
  const kit = brigid.char_4177_brigid({}, u.def.raw, def);
  assert.ok(!kit.skills.skchr_brigid_2.switchAttackMode);
  clean();
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const f = field(opts);
    assert.ok(f.sk.activate('test'));
    assert.deepEqual(f.mode(), [621.6, 11, true]);
    f.step();
    assert.equal(f.sk.timeLeft, 25 - 1 / 30);
    f.clean();
  }
});
