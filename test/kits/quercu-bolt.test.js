import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { effectiveProfile, performAttack } from '../../server/sim/ai.js';
import { chessRec, enemyRec, makeBattle } from '../helpers/battleHarness.js';

const raw = getVersionData('act3autochess@V3_1_1');
after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', skillIndex = 1, version = raw.config.version.id, patient = false, ...opts } = {}) {
  setGameData(raw);
  const guard = chessRec({ id: 'guard', skill: { trigger: { rule: 'NEVER' }, spType: 'INCREASE_WHEN_ATTACK' } });
  const data = new DataSource({ ...raw, config: { ...raw.config, version: { id: version } }, chess: { ...raw.chess, guard } });
  const units = [{ uid: 1, chessId: 'chess_char_1_11_' + grade, skillIndex, row: 10, col: 4 }];
  if (patient) units.push({ uid: 2, chessId: 'guard', row: 10, col: 5 });
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 6, units, autoFinish: false, hooks: [], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1), sk = u.skill, attacks = [], hits = [];
  assert.equal(sk.id, skillIndex ? 'skchr_quercu_2' : 'skchr_quercu_1');
  b.on('attack', c => { if (c.attacker === u) attacks.push([b.tickCount, c.isSkill]); });
  b.on('damaged', c => { if (c.source === u) hits.push([b.tickCount, c.dmg.type, c.target.id]); });
  const target = col => h.spawn('enemy_test', { pos: [10, col], def: enemyRec({ speed: 0, hp: 1e6 }) });
  return { ...h, u, sk, attacks, hits, target };
}

test('Quercus ordinary bolts move at eight tiles per second starting after release', () => {
  for (const grade of ['a', 'b']) for (const skillIndex of [0, 1]) for (const col of [4, 6]) {
    const { b, sk, attacks, hits, step, target, runUntil, invariants } = field({ grade, skillIndex });
    const e = target(col);
    assert.ok(runUntil(() => attacks.length > 0, 2));
    const release = b.tickCount - 1;
    assert.deepEqual(attacks, [[release, false]]);
    assert.equal(sk.active, false);
    const [shot] = b.projectiles.list;
    assert.deepEqual([shot.speed, shot.age, shot.x, shot.y], [8, 0, 4, 10]);
    assert.deepEqual(hits, []);
    if (col === 6) {
      step();
      assert.equal(shot.x, 4 + 8 / 30);
      step(6);
      assert.deepEqual(hits, []);
    }
    step();
    assert.deepEqual(hits, [[release + (col === 6 ? 8 : 1), 'arts', e.id]]);
    assert.equal(b.projectiles.list.length, 0);
    assert.equal(b.errorCount, 0);
    invariants();
  }
});

test('the ordinary bolt tracks a moving enemy and fizzles on a lost lock', () => {
  for (const lost of ['kill', 'replace']) {
    const { b, attacks, hits, step, target, runUntil, invariants } = field();
    const e = target(6);
    assert.ok(runUntil(() => attacks.length > 0, 2));
    step();
    const [shot] = b.projectiles.list;
    e.x = shot.x;
    e.y = 11;
    step();
    assert.deepEqual([shot.x, shot.y], [4 + 8 / 30, 10 + 8 / 30]);
    if (lost === 'kill') b.kill(e);
    else e.deploySeq++;
    step();
    assert.equal(b.projectiles.list.length, 0);
    assert.deepEqual(hits, []);
    assert.equal(b.errorCount, 0);
    invariants();
  }
});

test('both modes use flight, and S2 grants a point on arrival', () => {
  for (const grade of ['a', 'b']) for (const skillIndex of [0, 1]) {
    const { b, sk, attacks, unit, runUntil, step, invariants } = field({ grade, skillIndex, patient: true });
    const ally = unit(2);
    ally.hp = 500;
    sk.gainSp(sk.spCost, 'test');
    assert.ok(sk.activate('manual'));
    assert.ok(runUntil(() => attacks.length > 0, 3));
    assert.equal(sk.active, true);
    if (skillIndex) {
      assert.deepEqual(b.projectiles.list.map(p => [p.speed, p.age]), [[8, 0]]);
      step(3);
      assert.equal(ally.hp, 500);
      assert.equal(ally.skill.spTotal, 0);
      step();
    } else step(5);
    assert.ok(ally.hp > 500);
    assert.equal(ally.skill.spTotal, skillIndex);
    assert.equal(b.projectiles.list.length, 0);
    assert.equal(b.errorCount, 0);
    invariants();
  }
});

test('forced attacks and other rulesets retain the default bolt speed', () => {
  for (const opts of [{ forced: true }, { round: 14 }, { kind: 'unite' }, { modeId: 'mode_multi_normal' },
    { version: 'act3autochess@V3_1' }]) {
    const { b, u, target, attacks, runUntil } = field(opts);
    const e = target(6);
    if (opts.forced) assert.ok(b.forceAttack(u, [e]));
    else assert.ok(runUntil(() => attacks.length > 0, 2));
    assert.equal(b.projectiles.list[0].speed, 8);
    assert.equal(b.errorCount, 0);
  }
});

function fire(opts = {}) {
  const h = field({ patient: true, ...opts });
  const { b, u, unit, sk } = h, ally = unit(2);
  ally.hp = 100;
  u.atkCd = 999;
  if (opts.borrowed) u.def = { ...u.def, [opts.borrowed]: 'other' };
  assert.ok(sk.activate('test', { free: true }));
  assert.ok(h.runUntil(() => sk.active, 2));
  const profile = effectiveProfile(u);
  assert.equal(profile.dmgType, 'heal');
  performAttack(b, u, profile, [ally]);
  b.tickCount++; // Emulate the end of the release tick without advancing the shot.
  return { ...h, ally };
}

test('one S2 bolt still heals after the skill ends, even if its caster is replaced', () => {
  for (const reason of ['duration', 'interrupt', 'withdraw', 'redeploy']) {
    const { b, u, sk, ally, step } = fire();
    const atk = u.s.atk;
    ally.x = reason === 'redeploy' ? 11 : 7.05;
    if (reason === 'duration' || reason === 'interrupt') sk.end(reason);
    else b.retreat(u);
    if (reason === 'redeploy') {
      assert.ok(b.redeploy(u));
      assert.ok(sk.activate('test', { free: true }));
      u.base.atk = 10;
      u.markDirty();
    }
    step(reason === 'redeploy' ? 25 : 11);
    assert.equal(ally.hp, 100);
    step();
    if (reason === 'redeploy') assert.ok(sk.active);
    assert.equal(ally.hp, 100 + 0.75 * atk);
    assert.equal(ally.skill.spTotal, 0);
    assert.equal(b.errorCount, 0);
  }
});

test('a new patient life cannot inherit the S2 bolt, and unverified loadouts retain native healing', () => {
  const { b, ally, step } = fire();
  step();
  b.retreat(ally);
  assert.ok(b.redeploy(ally));
  ally.hp = 100;
  step(4);
  assert.equal(ally.hp, 100);
  assert.equal(ally.skill.spTotal, 0);
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' },
    { borrowed: 'standInFor' }, { borrowed: 'diyFor' }]) {
    const h = fire(opts);
    h.step(5);
    assert.equal(h.b.projectiles.list.length, 0);
    assert.ok(h.ally.hp > 100);
    assert.equal(h.ally.skill.spTotal, 1);
  }
});

test('S2 requests SP before HP changes, even at full health, respecting recovery locks and output cancellation', () => {
  for (const mode of ['injured', 'full', 'maxSp', 'noSp', 'healFree', 'noHeal', 'cancel', 'zero', 'end']) {
    const { b, sk, ally, step } = fire();
    const events = [], requests = [];
    if (mode === 'full') ally.hp = ally.s.maxHp;
    if (mode === 'maxSp') ally.skill.setSpTotal(ally.skill.spCost);
    if (['noSp', 'healFree', 'noHeal'].includes(mode)) b.addBuff(ally, { key: 'lock', flags: { [mode]: true } });
    const hp = ally.hp, sp = ally.skill.spTotal;
    const gain = ally.skill.gainSp.bind(ally.skill);
    ally.skill.gainSp = (amount, reason, ...args) => {
      if (reason === 'quercu') requests.push([amount, ally.hp]);
      return gain(amount, reason, ...args);
    };
    b.on('heal', c => {
      if (c.target !== ally) return;
      events.push('heal');
      if (mode === 'cancel') c.cancel = true;
      if (mode === 'zero') c.amount = 0;
      if (mode === 'end') sk.end('interrupt');
    });
    b.on('hpChanged', c => { if (c.target === ally) events.push('hp'); });
    step(3);
    assert.deepEqual(requests, []);
    step();
    const blocked = ['noHeal', 'healFree'].includes(mode), cancelled = ['zero', 'cancel'].includes(mode);
    assert.deepEqual(events, blocked ? [] : cancelled || mode === 'full' ? ['heal'] : ['heal', 'hp']);
    assert.deepEqual(requests, blocked || cancelled || mode === 'end' ? [] : [[1, hp]]);
    assert.equal(ally.skill.spTotal - sp, mode === 'injured' || mode === 'full' ? 1 : 0);
    assert.equal(b.errorCount, 0);
  }
});

test('the patient cannot inherit HP or SP when a heal or an SP hook replaces it', () => {
  for (const event of ['heal', 'spGain']) {
    const { b, ally, step } = fire();
    b.on(event, ctx => {
      if ((ctx.target ?? ctx.unit) !== ally) return;
      b.retreat(ally);
      b.redeploy(ally);
      ally.hp = 222;
    });
    step(4);
    assert.equal(ally.hp, 222);
    assert.equal(ally.skill.spTotal, 0);
    assert.equal(b.errorCount, 0);
  }
});

test('an ordinary damage bolt arriving during S2 is never a healing output', () => {
  const { b, sk, u, target, step, hits, runUntil } = field();
  const e = target(6);
  u.atkCd = 999;
  performAttack(b, u, u.profile, [e], { windup: 1 });
  e.x = 12;
  assert.ok(sk.activate('test', { free: true }));
  assert.ok(runUntil(() => sk.active, 2));
  assert.equal(hits.length, 0);
  let grants = 0;
  e.skill = { gainSp() { grants++; } };
  step(10);
  assert.equal(hits.length, 1);
  assert.equal(grants, 0);
  assert.equal(b.errorCount, 0);
});

test('a last point on the visit tick can be spent that tick, a later impact waits for the next visit', () => {
  for (const late of [false, true]) {
    const { b, ally, step } = fire();
    ally.x = late ? 5.5 : 5.3;
    ally.skill.setTrigger('SP_FULL');
    ally.skill.setSpTotal(ally.skill.spCost - 1);
    const times = [];
    b.on('spGain', c => { if (c.unit === ally) times.push(b.tickCount); });
    b.on('skillStart', c => { if (c.unit === ally) times.push(b.tickCount); });
    step(12);
    assert.deepEqual(times, late ? [28, 33] : [27, 27]);
    assert.equal(b.errorCount, 0);
  }
});
