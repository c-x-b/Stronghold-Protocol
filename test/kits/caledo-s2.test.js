import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function mirror({ grade = 'a', round = 5, skillIndex = 1 } = {}) {
  const data = getVersionData('act3autochess@V3_1_1');
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round, autoFinish: false, hooks: [], units: [
    { uid: 1, chessId: 'chess_char_1_20_' + grade, skillIndex, row: 9, col: 5 },
  ] });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.atkCd = 999;
  u.skill.setSpTotal(u.skill.spCost);
  assert.ok(u.skill.activate('test'));
  h.begun(u);
  const spawn = () => {
    const e = h.spawn('enemy_1045_hammer_2', { pos: [9, 5], mods: { defMul: 0, speedMul: 0, hpMul: 100 } });
    e.atkCd = 999;
    return e;
  };
  return { ...h, u, spawn };
}

function wind(h) {
  h.u.atkCd = 0;
  assert.ok(h.runUntil(() => !!h.u.swing, 1));
  h.step(h.u.swing.at - h.b.tickCount);
}

function record(h, e) {
  const events = [];
  for (const name of ['elementHit', 'elementBurst', 'damageApplying']) {
    h.b.on(name, ({ target }) => { if (target === e) events.push(name); });
  }
  return events;
}

test('Caledo S2 fills each main target before melee damage, even on a kill or a burst', () => {
  for (const grade of ['a', 'b']) {
    const h = mirror({ grade });
    const a = h.spawn(), b = h.spawn(), c = h.spawn();
    const ea = record(h, a), eb = record(h, b), ec = record(h, c);
    a.hp = 1;
    b.elem.anger = b.gaugeMax - 1;
    wind(h);
    assert.deepEqual(ea, []);
    h.step();
    assert.deepEqual(ea, ['elementHit', 'damageApplying']);
    assert.equal(a.alive, false);
    assert.deepEqual(eb, ['elementHit', 'elementBurst', 'damageApplying']);
    assert.deepEqual(ec, ['elementHit', 'damageApplying']);
    const expected = h.u.s.atk * 0.25 * (grade === 'b' ? 1.15 : 1);
    assert.ok(Math.abs(c.elem.anger - expected) < 1e-6);
    wind(h);
    h.step();
    assert.deepEqual(eb.slice(3), ['damageApplying'], 'a burst lock stops the fill only');
    assert.equal(h.b.errorCount, 0);
  }
});

test('Caledo S2 does not apply anger to splash, dead or hidden victims or on a cancelled strike', () => {
  for (const reason of ['splash', 'death', 'stealth', 'stun']) {
    const h = mirror();
    const a = h.spawn();
    const ea = record(h, a);
    wind(h);
    assert.equal(a.blockedBy, h.u);
    if (reason === 'splash') {
      const c = h.spawn();
      const ec = record(h, c);
      h.u.swing.prof.splashRadius = 1;
      h.step();
      assert.deepEqual(ec, ['damageApplying']);
      assert.deepEqual(ea, ['elementHit', 'damageApplying']);
    } else {
      if (reason === 'death') h.b.kill(a);
      if (reason === 'stealth') {
        h.b.releaseBlocked(h.u);
        a.x += 3;
        h.b.addBuff(a, { key: 'hide', flags: { stealth: true } });
      }
      if (reason === 'stun') h.b.applyStatus(h.u, 'stun', { duration: 1 });
      h.step();
      assert.deepEqual(ea, [], reason);
    }
    assert.equal(h.b.errorCount, 0);
  }
});

test('Caledo S1 and S2 outside regulation keep the post-hit fill', () => {
  for (const opts of [{ skillIndex: 0 }, { round: 14 }]) {
    const h = mirror(opts);
    const e = h.spawn();
    const events = record(h, e);
    wind(h);
    h.step();
    assert.deepEqual(events, ['damageApplying', 'elementHit']);
  }
});

test('Caledo converts the value between ordered injury effects, including before a later full shield', () => {
  const { b, u, spawn } = mirror();
  const e = spawn();
  const events = [];
  b.on('elementHit', ({ source, target, dmg }) => {
    events.push([source.id, target.id, dmg.element, dmg.amount]);
  });
  b.addBuff(u, { key: 'cap', injuryPriority: 1, injury(ev) { ev.amount = Math.min(1000, ev.amount); } });
  b.addBuff(u, { key: 'seen', injury(ev) { events.push(['after', ev.amount]); } });
  b.addBuff(u, { key: 'late', shieldHits: 1 });
  const incoming = () => b.dealDamage({ source: e, target: u, type: 'arts', amount: 2000 });
  assert.equal(incoming(), 0);
  assert.deepEqual(events, [[u.id, u.id, 'anger', 150], ['after', 700]]);
  b.addBuff(u, { key: 'early', injuryPriority: 2, shieldHits: 1 });
  assert.equal(incoming(), 0);
  b.addBuff(u, { key: 'cancel', injuryPriority: 2, injury(ev) { ev.block(); } });
  assert.equal(incoming(), 0);
  assert.equal(events.length, 2);
  b.removeBuff(u, 'cancel');
  for (const type of ['true', 'elemental']) b.dealDamage({ source: e, target: u, amount: 100, type });
  u.skill.stop();
  incoming();
  assert.equal(events.filter(a => a[2] === 'anger').length, 1);
  assert.equal(b.errorCount, 0);
});

test('Caledo conversion can trigger a burst before lethal physical or arts damage', () => {
  for (const type of ['phys', 'arts']) {
    const { b, u, spawn } = mirror();
    const e = spawn();
    u.hp = 1;
    u.elem.anger = u.gaugeMax - 1;
    const events = record({ b }, u);
    b.on('hpDamage', () => events.push('hp'));
    b.dealDamage({ source: e, target: u, amount: 2000, type });
    assert.deepEqual(events, ['damageApplying', 'elementHit', 'elementBurst', 'hp']);
    assert.equal(u.alive, false);
    assert.equal(b.errorCount, 0);
  }
});

test('Caledo self-fill stays with the departing life even if a later injury effect redeploys her', () => {
  const { b, u, spawn } = mirror();
  const e = spawn();
  const life = u.deploySeq;
  const seen = [];
  b.on('elementHit', ({ target }) => seen.push(target.deploySeq));
  b.addBuff(u, { key: 'exit', injury(ev) {
    ev.block();
    b.retreat(u);
    b.redeploy(u);
  } });
  b.dealDamage({ source: e, target: u, amount: 100, type: 'arts' });
  assert.ok(u.deployed && u.deploySeq !== life);
  assert.deepEqual(seen, [life]);
  assert.equal(u.elem.anger, 0);
  assert.equal(b.errorCount, 0);
});

test('Caledo S2 still defers conversion outside regulation', () => {
  const { b, u, spawn } = mirror({ round: 14 });
  const events = record({ b }, u);
  b.on('hpDamage', () => events.push('hp'));
  b.dealDamage({ source: spawn(), target: u, amount: 100, type: 'arts' });
  assert.deepEqual(events, ['damageApplying', 'hp', 'elementHit']);
});
