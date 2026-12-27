import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { mitigate } from '../../server/sim/attack/calculation.js';
import { makeBattle } from '../helpers/battleHarness.js';

const raw = getVersionData('act3autochess@V3_1_1');
after(() => { setGameData(null); resetData(); });
const branch = ['1_01', 1], saria = ['5_17', 2], jessica = ['4_14', 1], caledo = ['1_20', 1], yak = ['1_06', 0], blemsh = ['3_12', 1];
const cases = [[branch, [11, 5], 0], [saria, [10, 7], 0], [jessica, [11, 6], 6], [caledo, [10, 4], 15], [yak, [10, 4], 0], [blemsh, [10, 6], 0]];
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`);

function field(rows, { split = false, grade = 'a', version = raw.config.version.id, ...opts } = {}) {
  setGameData(raw);
  const data = new DataSource({ ...raw, config: { ...raw.config, version: { id: version } } });
  const units = rows.map(([id, skillIndex, dir = 'RIGHT'], i) => ({
    uid: i + 1, chessId: 'chess_char_' + id + '_' + grade, row: 10, col: 4 + 2 * i, dir, skillIndex,
  }));
  const players = split ? units.map((u, seat) => ({
    playerId: 'p' + seat, seat, side: 'L', colOffset: 0, units: [u], bonds: {}, playerEffects: [],
  })) : undefined;
  // Use production defaults for both the direct cooldown and the initial manual delay.
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 4, units, players,
    autoFinish: false, flags: { startOpCooldown: undefined }, ...opts });
  const b = h.b, starts = [];
  b.on('skillStart', ({ unit, reason }) => starts.push([b.tickCount, unit.uid, reason]));
  b.start();
  for (const { uid } of units) h.unit(uid).skill.gainSp(999, 'test');
  const u = h.unit(1);
  const enemy = (pos) => {
    const e = h.spawn('enemy_1251_lysyta', { pos, mods: { speedMul: 0, hpMul: 500 } });
    e.atkCd = 999;
    return e;
  };
  assert.equal(b.errorCount, 0);
  return { ...h, starts, u, sk: u.skill, enemy };
}

function hit(b, source, target) {
  b.dealDamage({ source, target, amount: 1, type: 'true' });
}

test('selected manual range spends one charge on the list visit, then starts after its own lead', () => {
  for (const [row, pos, lead] of cases) for (const grade of ['a', 'b']) {
    const { b, u, sk, enemy, step, starts, invariants } = field([row], { grade });
    const e = enemy(pos);
    u.atkCd = 999;
    assert.equal(sk.usesManualChecks, false);
    assert.equal(sk.opReadyAt, 3);
    step(21);
    assert.equal(sk.activations, 0);
    assert.equal(sk.charges, 1);
    if (row === caledo || row === yak) {
      assert.equal(b._checkBlock(e), true);
      assert.ok(e.blockedBy === u);
    } else {
      assert.equal(e.blockedBy, null);
      assert.equal(b.anyEnemyInKeys(u.rangeKeys, u), false);
    }
    const atk = u.s.atk;
    step();
    assert.equal(sk.activations, 1);
    assert.equal(sk.charges, 0);
    assert.equal(sk._skipChecks, 10);
    assert.equal(sk.opReadyAt, 3);
    if (lead) {
      assert.equal(sk.cast?.windup, true);
      assert.equal(sk.active, false);
      assert.equal(u.s.atk, atk);
      step(lead - 1);
      assert.deepEqual(starts, []);
      step();
    }
    assert.deepEqual(starts, [[21 + lead, 1, 'SKILL_RANGE']]);
    assert.equal(sk.active, true);
    if (row === jessica) close(u.s.atk, atk * (grade === 'a' ? 1.45 : 1.6));
    step(12);
    assert.equal(sk.activations, 1);
    assert.equal(b.errorCount, 0);
    invariants();
  }
});

test('only a live enemy on the selected grid counts, even when the operator faces left', () => {
  const { b, enemy, sk, step } = field([[...jessica, 'LEFT']]);
  enemy([11, 6]);
  const gone = enemy([11, 2]);
  step(21);
  b.kill(gone);
  step();
  assert.equal(sk.activations, 0);
  enemy([11, 2]);
  step(6);
  assert.equal(sk.activations, 1);
});

test('Saria S3 ignores hurt allies without enemies in range, S1 and S2 still heal automatically', () => {
  const { unit, sk, enemy, step } = field([saria, yak]);
  unit(2).hp *= 0.4;
  enemy([10, 8]);
  step(22);
  assert.equal(sk.activations, 0);
  for (const index of [0, 1]) {
    const a = field([['5_17', index]]);
    assert.equal(a.sk.usesDamageRangeCheck, false);
    a.step(22);
    assert.equal(a.sk.activations, 0);
    a.u.hp *= 0.4;
    a.step(15);
    assert.equal(a.sk.activations, 1);
  }
});

test('Branch applies tremble to ground enemies for five seconds and ends after fifteen', () => {
  const { b, u, sk, enemy, step } = field([branch]);
  const atk = u.s.atk;
  enemy([10, 6]);
  step(22);
  assert.equal(sk.activations, 0);
  const e = enemy([11, 5]);
  step(6);
  close(u.s.atk, 2 * atk);
  assert.ok(e.s.flags.tremble);
  step(149);
  assert.ok(e.s.flags.tremble);
  step(2);
  assert.ok(!e.s.flags.tremble);
  step(298);
  assert.ok(sk.active);
  step();
  assert.equal(sk.active, false);
  close(u.s.atk, atk);
  assert.equal(b.errorCount, 0);
});

test('no enemy is required on the direct channel, which still has the default three-second delay', () => {
  for (const [row, , lead] of cases) {
    const { b, u, sk, enemy, step, starts } = field([row]);
    const e = enemy([10, 10]);
    step(89);
    hit(b, e, u);
    assert.equal(sk.activations, 0);
    step();
    hit(b, e, u);
    assert.equal(sk.activations, 1);
    assert.equal(sk._skipChecks, 0);
    close(sk.opReadyAt, 6);
    step(lead + 2);
    assert.deepEqual(starts, [[90 + lead, 1, 'TAKE_DAMAGE']]);
  }
});

test('same-tick damage and range spend once in either order, with one list success per player', () => {
  for (const first of ['damage', 'list']) {
    const { b, u, sk, enemy, step, starts } = field([branch, saria], { flags: { startOpCooldown: 0 } });
    const e = enemy([11, 5]);
    step(21);
    if (first === 'damage') hit(b, e, u);
    else b.on('tick', () => hit(b, e, u), { once: true });
    step();
    assert.equal(sk.activations, 1);
    assert.equal(sk.charges, 0);
    assert.equal(sk._skipChecks, first === 'damage' ? 0 : 10);
    step(6);
    assert.deepEqual(starts, [[21, 1, first === 'damage' ? 'TAKE_DAMAGE' : 'SKILL_RANGE'],
      [first === 'damage' ? 21 : 27, 2, 'SKILL_RANGE']]);
  }
  const h = field([branch, saria], { split: true });
  h.enemy([11, 5]);
  h.step(22);
  assert.deepEqual(h.starts, [[21, 1, 'SKILL_RANGE'], [21, 2, 'SKILL_RANGE']]);
});

test('an accepted windup skips the suffix, retreat cancels its start and a new life inherits no skip', () => {
  for (const row of [jessica, caledo]) {
    const { b, u, sk, unit, starts, step, enemy } = field([row, saria]);
    enemy(row === jessica ? [11, 6] : [10, 4]);
    step(22);
    assert.equal(sk.activations, 1);
    assert.equal(unit(2).skill.activations, 0);
    b.retreat(u);
    assert.ok(b.redeploy(u));
    assert.equal(sk._skipChecks, 0);
    step(20);
    assert.deepEqual(starts, [[27, 2, 'SKILL_RANGE']]);
    assert.equal(sk.active, false);
  }
});

test('replacing the first operator in skillStart consumes the visit but leaves no cooldown on the replacement', () => {
  const { b, u, sk, step, enemy, starts } = field([branch, saria]);
  enemy([11, 5]);
  b.on('skillStart', () => {
    b.retreat(u);
    b.redeploy(u);
    sk.gainSp(999, 'test');
  }, { once: true });
  step(22);
  assert.equal(sk._skipChecks, 0);
  assert.equal(sk.opCooling, false);
  step(12);
  assert.deepEqual(starts, [[21, 1, 'SKILL_RANGE'], [27, 1, 'SKILL_RANGE'], [33, 2, 'SKILL_RANGE']]);
  assert.equal(b.errorCount, 0);
});

test('an explicit operation delay, SP shortage, silence and control all block the list cast', () => {
  for (const reason of ['delay', 'sp', 'silence', 'stun']) {
    const { b, u, sk, step, enemy } = field([jessica], reason === 'delay' ? { flags: { startOpCooldown: 0.8 } } : {});
    enemy([11, 6]);
    step(21);
    if (reason === 'sp') sk.setSpTotal(sk.spCost - 1);
    if (reason === 'silence' || reason === 'stun') b.addBuff(u, { key: 'stop', flags: { [reason]: true } });
    step();
    assert.equal(sk.activations, 0);
    b.removeBuff(u, 'stop');
    sk.gainSp(1, 'test');
    step(6);
    assert.equal(sk.activations, 1);
  }
});

test('a fresh attack search rejects a released or unselectable target, then finds a new one during cooldown', () => {
  for (const row of [caledo, yak]) {
    const { b, u, sk, enemy, step } = field([row]);
    u.atkCd = 999;
    const e = enemy([10, 4]);
    step(21);
    assert.ok(b._checkBlock(e));
    b._setHidden(e, true);
    assert.ok(e.alive && !e.blockedBy && !u.blocking.length);
    step();
    assert.equal(sk.activations, 0);
    const other = enemy([10, 4]);
    b.addBuff(other, { key: 'hidden', flags: { untargetable: true } });
    step(6);
    assert.equal(sk.activations, 0);
    b.removeBuff(other, 'hidden');
    step(6);
    assert.equal(sk.activations, 1);
  }
});

test('one Mirror cuts both damage types, builds anger on self and applies it to the main target on attack', () => {
  const { b, u, enemy, step } = field([caledo]);
  const e = enemy([10, 4]);
  u.atkCd = 999;
  step(37);
  for (const type of ['phys', 'arts']) {
    const hp = u.hp, anger = u.elem.anger ?? 0;
    b.dealDamage({ source: e, target: u, amount: 1000, type });
    close(hp - u.hp, mitigate(1000, type, u.s, {}) * 0.7);
    assert.ok(u.elem.anger > anger);
    assert.ok(!e.elem.anger);
  }
  b.forceAttack(u, [e]);
  assert.ok(e.elem.anger > 0);
  assert.equal(u.buffs.filter(x => x.key === 'caledo:mirror').length, 1);
});

test('Yak S1 grants HP and regeneration for 27 seconds and releases them after a nonlethal unblock', () => {
  const { b, u, enemy, step } = field([yak]);
  const e = enemy([10, 4]);
  const hp = u.s.maxHp;
  step(22);
  close(u.s.maxHp, hp * 1.3);
  assert.equal(u.s.hpRegen, 25);
  b._setHidden(e, true);
  u.hp = hp;
  step(30);
  close(u.hp, hp + 25);
  step(779);
  assert.ok(u.skill.active);
  step();
  close(u.s.maxHp, hp);
  assert.equal(u.s.hpRegen, 0);
});

test('Jessica S1 stays automatic and other damage-only skills still wait for damage', () => {
  const auto = field([['4_14', 0]]);
  auto.step(22);
  assert.deepEqual(auto.starts, [[10, 1, 'SP_FULL']]);
  for (const row of [['4_14', 2], ['1_01', 0], ['1_06', 1]]) {
    const h = field([row]);
    assert.equal(h.sk.usesDamageRangeCheck, false);
    h.enemy([10, 4]);
    h.step(22);
    assert.equal(h.sk.activations, 0);
  }
});

test('custom rules, substitutions and other rulesets never gain this channel', () => {
  for (const opts of [{ round: 14 }, { kind: 'boss' }, { kind: 'unite' }, { modeId: 'mode_multi_normal' },
    { version: 'act3autochess@V3_1' }]) {
    const h = field([branch], opts);
    h.enemy([11, 5]);
    h.step(22);
    assert.equal(h.sk.activations, 0);
  }
  for (const fieldName of ['standInFor', 'diyFor', 'override']) {
    const h = field([branch]);
    if (fieldName === 'override') h.sk.setTrigger('NEVER');
    else h.u.def = { ...h.u.def, [fieldName]: 'other' };
    h.enemy([11, 5]);
    h.step(22);
    assert.equal(h.sk.activations, 0);
  }
});

test('Blemishine S2 can spend the last SP from an attack without a block or hit, then enables Raid', () => {
  const { b, u, sk, enemy, starts, step } = field([blemsh], {
    grade: 'b', bonds: { raidShip: { active: true, count: 2, tier: 1, layers: 44 } },
  });
  u.atkCd = 999;
  step(21);
  const near = enemy([10, 5]), far = enemy([10, 6]);
  sk.setSpTotal(15);
  assert.equal(sk.charges, 0);
  b.forceAttack(u, [near]);
  assert.equal(sk.spTotal, 16);
  b.kill(near);
  assert.equal(u.blocking.length, 0);
  const atk = u.s.atk;
  step();
  close(u.s.atk, atk * 1.7);
  const foot = enemy([10, 4]);
  step(16);
  assert.deepEqual(starts, [[21, 1, 'SKILL_RANGE']]);
  assert.ok(u.findBuff('bond:raidShip')?.mods.atkPct > 0);
  assert.ok(foot.s.flags.sleep);
  assert.ok(!far.s.flags.sleep);
  assert.equal(b.errorCount, 0);
});

test('Blemishine checks living foes in the diamond, independently of ally injury and blocking', () => {
  const { b, u, unit, sk, enemy, step } = field([blemsh, yak]);
  unit(2).hp *= 0.5;
  enemy([10, 1]);
  const gone = enemy([10, 2]);
  step(21);
  b.kill(gone);
  step();
  assert.equal(sk.activations, 0);
  const e = enemy([10, 4]);
  b.addBuff(u, { key: 'stop', flags: { silence: true } });
  step(6);
  assert.equal(sk.activations, 0);
  assert.equal(b._checkBlock(e), true);
  b.removeBuff(u, 'stop');
  b.addBuff(u, { key: 'release', flags: { noBlock: true } });
  b.releaseBlocked(u);
  assert.equal(e.blockedBy, null);
  step(6);
  assert.equal(sk.activations, 1);
});

test('Blemishine S2 double triggers spend once and other loadouts keep their rules', () => {
  for (const first of ['damage', 'list']) {
    const { b, u, sk, step, enemy, starts } = field([blemsh], { flags: { startOpCooldown: 0 } });
    const source = enemy([10, 6]);
    step(21);
    if (first === 'damage') hit(b, source, u);
    else b.on('tick', () => hit(b, source, u), { once: true });
    step(7);
    assert.deepEqual(starts, [[21, 1, first === 'damage' ? 'TAKE_DAMAGE' : 'SKILL_RANGE']]);
    assert.equal(sk.charges, 0);
  }
  for (const name of ['standInFor', 'diyFor', 'otherVersion', 's3']) {
    const { u, sk } = field([name === 's3' ? ['3_12', 2] : blemsh], name === 'otherVersion' ? { version: 'act3autochess@V3_1' } : {});
    if (name === 'standInFor' || name === 'diyFor') u.def = { ...u.def, [name]: 'other' };
    assert.ok(!sk.usesDamageRangeCheck);
  }
});

const bison = ['1_14', 0];
test('Bison S1 checks underfoot before a hit, even on cooldown, and the shared skill alone is insufficient', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, sk, step, enemy, starts } = field([bison], { grade });
    assert.equal(sk.id, 'skcom_def_up[3]');
    assert.deepEqual([sk.initSp, sk.spCost], grade === 'a' ? [5, 40] : [10, 35]);
    u.atkCd = 999;
    const e = enemy([10, 4]);
    step(21);
    assert.equal(sk.activations, 0);
    step();
    assert.deepEqual(starts, [[21, 1, 'SKILL_RANGE']]);
    hit(b, e, u);
    assert.equal(sk.activations, 1);
    assert.equal(sk.charges, 0);
  }
  for (const boundary of ['other', 'range', 'version', 'round']) {
    const h = field([bison], boundary === 'version' ? { version: 'act3autochess@V3_1' } : boundary === 'round' ? { round: 14 } : {});
    if (boundary === 'other') h.u.def = { ...h.u.def, charId: 'char_150_snakek' };
    h.enemy([10, boundary === 'range' ? 5 : 4]);
    h.step(28);
    assert.equal(h.sk.activations, 0);
  }
});

const mechanic = ['6_15', 2];
test('Mechanist S3 checks her own attack grid, then charges each available or returning Graf once', () => {
  for (const state of ['deployed', 'returning', 'none']) {
    const units = [{ uid: 1, chessId: 'chess_char_6_15_a', row: 10, col: 4, skillIndex: 2, dir: 'RIGHT' }];
    if (state !== 'none') units.push({ uid: 2, kind: 'token', tokenId: 'token_10069_mcnist_mcgraf', ownerUid: 1, row: 10, col: 8, dir: 'RIGHT' });
    const { b, u, sk, step, enemy, starts, unit } = field([mechanic], { units });
    const t = state === 'none' ? null : unit(2);
    const charges = [];
    b.on('death', c => { if (c.unit === t && t.mem.charging) charges.push(b.tickCount); });
    u.atkCd = 999;
    enemy([10, 8]);
    step(22);
    assert.equal(sk.activations, 0);
    if (t) assert.ok(t.alive);
    if (state === 'returning') b.retreat(t, { reason: 'expired', permanent: true });
    enemy([10, 5]);
    step(6);
    assert.equal(sk.activations, 1);
    assert.ok(sk.cast?.windup);
    assert.deepEqual(charges, []);
    step(10);
    assert.deepEqual(starts, [[36, 1, 'SKILL_RANGE']]);
    assert.equal(charges.length, state === 'deployed' ? 1 : 0);
    if (state === 'returning') t.mem.readyAt = b.time;
    step(50);
    assert.equal(charges.length, t ? 1 : 0);
    assert.equal(b.errorCount, 0);
  }
});

test('Mechanist S3 can be interrupted before the charge and its next life has a fresh list gate', () => {
  const { b, u, sk, enemy, step, starts } = field([mechanic], { grade: 'b' });
  assert.deepEqual([sk.initSp, sk.spCost], [22, 41]);
  enemy([10, 5]);
  step(22);
  assert.ok(sk.cast?.windup);
  b.retreat(u);
  step(10);
  assert.deepEqual(starts, []);
  assert.ok(b.redeploy(u));
  assert.equal(sk._skipChecks, 0);
  assert.ok(!field([mechanic], { round: 14 }).sk.usesDamageRangeCheck);
});

const acrbot = ['5_22', 0];
test('Acrbot S1 can react to a distant hit without gaining offensive SP', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, sk, step, enemy, starts } = field([acrbot], { grade });
    assert.equal(sk.rule, 'TAKE_DAMAGE');
    assert.deepEqual([sk.initSp, sk.spCost], grade === 'a' ? [5, 21] : [10, 18]);
    const e = enemy([10, 10]);
    step(90);
    sk.setSpTotal(sk.spCost - 1);
    hit(b, e, u);
    assert.equal(sk.spTotal, sk.spCost - 1);
    assert.equal(sk.activations, 0);
    sk.gainSp(1, 'test');
    hit(b, e, u);
    assert.deepEqual(starts, [[90, 1, 'TAKE_DAMAGE']]);
    assert.equal(sk._skipChecks, 0);
    assert.equal(sk.charges, 0);
  }
});

test('Acrbot S1 can spend the final attack SP on her list visit, preserving elite reach', () => {
  for (const grade of ['a', 'b']) {
    const { b, u, sk, step, enemy, starts } = field([acrbot], { grade });
    u.atkCd = 999;
    const e = enemy([10, grade === 'b' ? 7 : 6]);
    sk.setSpTotal(sk.spCost - 1);
    step(21);
    assert.ok(b.forceAttack(u, [e]));
    assert.ok(sk.ready);
    step();
    assert.deepEqual(starts, [[21, 1, 'SKILL_RANGE']]);
    assert.equal(sk._skipChecks, 10);
  }
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const h = field([acrbot], opts);
    assert.equal(h.sk.rule, 'DEFAULT');
    h.step(90);
    hit(h.b, h.enemy([10, 10]), h.u);
    assert.equal(h.sk.activations, 0);
  }
});

const yu = ['4_07', 1];
test('Yu S2 keeps the thirteen-tile list search and checks remote damage after its own cooldown', () => {
  for (const grade of ['a', 'b']) {
    const h = field([yu], { grade });
    assert.equal(h.sk.triggerGrid.length, 13);
    assert.equal(h.sk.opReadyAt, 3);
    const e = h.enemy([10, 9]);
    h.step(89);
    hit(h.b, e, h.u);
    assert.equal(h.sk.activations, 0);
    h.step();
    hit(h.b, e, h.u);
    assert.deepEqual(h.starts, [[90, 1, 'TAKE_DAMAGE']]);
    assert.equal(h.sk._skipChecks, 0);
    close(h.sk.opReadyAt, 6);
    const near = field([yu], { grade });
    near.enemy([10, 6]);
    near.step(22);
    assert.deepEqual(near.starts, [[21, 1, 'SKILL_RANGE']]);
  }
});

test('Yu S2 damage consumes no list visit for the next operator, and stays off on older boards', () => {
  const h = field([yu, bison], { flags: { startOpCooldown: 0 } });
  const e = h.enemy([10, 6]);
  h.step(21);
  hit(h.b, e, h.u);
  h.step();
  assert.deepEqual(h.starts, [[21, 1, 'TAKE_DAMAGE'], [21, 2, 'SKILL_RANGE']]);
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const old = field([yu], opts);
    old.step(90);
    hit(old.b, old.enemy([10, 9]), old.u);
    assert.equal(old.sk.activations, 0);
  }
});

const shu = ['5_05', 2];
test('Shu S3 retains its injured ally list check and also accepts a hit before the first visit', () => {
  for (const grade of ['a', 'b']) {
    const h = field([shu], { grade, flags: { startOpCooldown: 0 } });
    assert.equal(h.sk.triggerAllies, true);
    assert.equal(h.sk.usesDamageRangeCheck, false);
    h.step(12);
    hit(h.b, h.enemy([10, 9]), h.u);
    assert.equal(h.sk.activations, 1);
    assert.equal(h.sk._skipChecks, 0);
    h.step(18);
    assert.equal(h.sk.activations, 1);
    assert.deepEqual(h.starts, [[17, 1, 'TAKE_DAMAGE']]);
    const friend = field([shu, bison], { grade });
    friend.unit(2).hp /= 2;
    friend.step(30);
    assert.deepEqual(friend.starts, [[26, 1, 'SKILL_RANGE']]);
    const foe = field([shu], { grade });
    foe.enemy([10, 5]);
    foe.step(30);
    assert.equal(foe.sk.activations, 0);
  }
});

test('Shu S3 damage observes silence and direct cooldown; other selections and modes are unchanged', () => {
  const { b, u, sk, step, enemy } = field([shu]);
  const e = enemy([10, 10]);
  hit(b, e, u);
  assert.equal(sk.activations, 0);
  u.hp = u.s.maxHp;
  step(90);
  b.addBuff(u, { key: 'silence', flags: { silence: true } });
  hit(b, e, u);
  assert.equal(sk.activations, 0);
  b.removeBuff(u, 'silence');
  hit(b, e, u);
  assert.equal(sk.activations, 1);
  assert.ok(!field([shu], { round: 14 }).sk.alsoChecksDamage);
  assert.ok(!field([['5_05', 0]]).sk.alsoChecksDamage);
});

const underflow = ['3_10', 1];
test('Underflow S2 checks the exact skill line, ignoring extra reach and blockers outside it', () => {
  for (const grade of ['a', 'b']) {
    const { u, b, sk, enemy, step, starts } = field([underflow], { grade });
    assert.equal(sk.triggerGrid.length, 4);
    u.atkCd = 999;
    b.addBuff(u, { key: 'reach', mods: { rangeExtend: 3 } });
    enemy([10, 8]);
    const side = enemy([10, 4]);
    assert.ok(b._checkBlock(side));
    side.y += 1;
    step(22);
    assert.equal(side.blockedBy, u);
    assert.equal(sk.activations, 0);
    b.releaseBlocked(u);
    assert.equal(side.blockedBy, null);
    enemy([10, 7]);
    step(12);
    assert.deepEqual(starts, [[33, 1, 'SKILL_RANGE']]);
  }
});

test('Underflow S2 accepts an off-line hit but only after the direct cooldown', () => {
  const { b, u, step, enemy, starts, sk } = field([underflow]);
  const side = enemy([8, 4]);
  step(89);
  hit(b, side, u);
  assert.equal(sk.activations, 0);
  step();
  hit(b, side, u);
  assert.equal(sk._skipChecks, 0);
  step(7);
  assert.deepEqual(starts, [[96, 1, 'TAKE_DAMAGE']]);
  assert.ok(!field([underflow], { round: 14 }).sk.alsoChecksDamage);
  assert.ok(!field([['3_10', 0]]).sk.alsoChecksDamage);
});

test('Cuora S2 searches while still able to attack, before the skill turns attacks off', () => {
  const cuora = ['2_12', 1];
  const { b, u, sk, step, enemy, starts } = field([cuora]);
  assert.equal(sk.id, 'skchr_snakek_2');
  assert.deepEqual([sk.initSp, sk.spCost], [0, 40]);
  u.atkCd = 999;
  const e = enemy([10, 4]);
  step(21);
  assert.ok(!sk.active);
  assert.ok(e.blockedBy === u);
  step();
  assert.deepEqual(starts, [[21, 1, 'SKILL_RANGE']]);
  assert.ok(sk.attackOverride()?.noAttack);
  b.releaseBlocked(u);
  assert.equal(e.blockedBy, null);
  hit(b, e, u);
  assert.equal(sk.activations, 1);
  assert.ok(!field([cuora], { round: 14 }).sk.usesDamageRangeCheck);
  assert.ok(!field([['2_12', 0]]).sk.usesDamageRangeCheck);
});

const solo = { modeId: 'mode_single_18' };

test('solo 角峰 S1: force a fresh attack search, not a full-SP cast or a damage prerequisite', () => {
  const { sk, u, step, starts, enemy, b } = field([yak], solo);
  step(93);
  assert.equal(sk.activations, 0);
  u.atkCd = 999;
  const e = enemy([10, 4]);
  b._checkBlock(e);
  step();
  assert.deepEqual(starts, [[93, 1, 'SKILL_RANGE']]);
  assert.equal(u.hpRatio, 1);
  assert.equal(sk._skipChecks, 10);
});

test('solo 角峰 S1: a lost blocker does not stick, a direct hit still starts the skill', () => {
  const { sk, u, step, starts, enemy, b } = field([yak], solo);
  step(93);
  const e = enemy([10, 4]);
  b._checkBlock(e);
  b.kill(e, null);
  step();
  assert.equal(sk.activations, 0);
  hit(b, enemy([10, 9]), u);
  assert.equal(starts[0][2], 'TAKE_DAMAGE');
  step(6);
  assert.equal(sk.activations, 1);
});

test('solo attack search stays on the selected regular owner and version', () => {
  for (const opts of [{ ...solo, round: 14 }, { ...solo, version: 'act3autochess@V3_1' }, { modeId: 'mode_single_17' }]) {
    const { sk, step, enemy } = field([yak], opts);
    enemy([10, 4]);
    step(100);
    assert.equal(sk.activations, 0);
  }
});

test('solo 塞雷娅 S3: use the selected grid without a block, skip a stunned scan and resume once', () => {
  const { b, u, sk, step, starts, enemy } = field([saria], solo);
  const e = enemy([10, 7]);
  step(21);
  b.applyStatus(u, 'stun', { duration: 0.1, source: e });
  step();
  assert.equal(sk.activations, 0);
  step(6);
  assert.equal(e.blockedBy, null);
  assert.equal(u.hpRatio, 1);
  assert.deepEqual(starts, [[27, 1, 'SKILL_RANGE']]);
  assert.equal(sk.charges, 0);
});

test('solo 塞雷娅 S3: direct damage and a scan cannot spend twice, other skills keep their triggers', () => {
  const { b, u, sk, step, starts, enemy } = field([saria], solo);
  const e = enemy([10, 9]);
  step(93);
  assert.equal(sk.activations, 0);
  enemy([10, 7]);
  hit(b, e, u);
  step();
  assert.deepEqual(starts, [[93, 1, 'TAKE_DAMAGE']]);
  const other = field([['5_17', 0]], solo);
  assert.ok(!other.sk.usesDamageRangeCheck);
});
