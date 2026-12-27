import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { sortAllyTargets } from '../../server/sim/targeting.js';
import { readers, close } from '../helpers/bondReaders.js';

after(() => { setGameData(null); resetData(); });

function field({ count = 3, ...opts } = {}) {
  const h = readers('lethaniaShip', { count, layers: 40, ...opts });
  const { b } = h;
  let draws = 0;
  b.rng = Object.assign(() => { draws++; return 0.99; }, b.rng);
  const notes = () => b.allyUnits.filter(u => u.kind === 'token' && u.alive);
  const summon = () => {
    b.kill(h.spawn('enemy_1046_agent', { pos: [10, 9], mods: { speedMul: 0 } }), h.a);
    return notes().at(-1);
  };
  return { ...h, notes, summon, draws: () => draws };
}

test('a new note cannot advance a Lethanien operator’s next personal layer read', () => {
  const { b, a, renew, step, add, summon } = field();
  close(a.s.atk, 1700);
  renew(a);
  close(a.s.atk, 1000);
  step(3);
  close(a.s.atk, 1700);
  add(1);
  assert.equal(summon().defId, 'enemy_9025_aclts');
  step(5);
  close(a.s.atk, 1700);
  assert.ok(b.moveRedeploy(a, 11, 4));
  step();
  close(a.s.atk, 1710);
  b.removeBuff(a, 'bond:lethania');
  step(9);
  close(a.s.atk, 1710);
  assert.equal(b.errorCount, 0);
});

test('outside regulation the common layer refresh still reaches operators', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_single_18' }]) {
    const { a, add, step } = field(opts);
    add(1);
    step(2);
    close(a.s.atk, 1710);
  }
});

test('each note starts on its first update and resamples independently of new arrivals', () => {
  const { b, summon, step, add, notes } = field();
  const one = summon(), two = summon();
  for (const t of [one, two]) close(t.s.atk, t.base.atk);
  step(4);
  add(1);
  const three = summon();
  close(three.s.atk, three.base.atk);
  step(4);
  close(three.s.atk, three.base.atk * 1.71);
  for (const t of [one, two]) close(t.s.atk, t.base.atk * 1.7);
  b.kill(two);
  const four = summon();
  assert.equal(notes().length, 3);
  close(four.s.atk, four.base.atk);
  step();
  for (const t of [one, three, four]) {
    close(t.s.atk, t.base.atk * 1.71);
    assert.equal(t.buffs.filter(x => x.key === 'bond:lethania').length, 1);
  }
  assert.ok(!two.alive);
  assert.equal(b.errorCount, 0);
});

test('chorus attack is delayed but its operator attack speed aura retains its own lifetime', () => {
  const { b, a, summon, step, add } = field({ count: 6 });
  b.rng = () => 0;
  const t = summon();
  assert.equal(t.defId, 'enemy_9026_acltm');
  close(t.s.atk, t.base.atk);
  close(a.s.aspd, 120);
  step();
  close(t.s.atk, t.base.atk * 1.7);
  add(1);
  step(7);
  close(t.s.atk, t.base.atk * 1.7);
  step();
  close(t.s.atk, t.base.atk * 1.71);
  close(a.s.aspd, 120);
  b.kill(t);
  close(a.s.aspd, 100);
  assert.equal(b.errorCount, 0);
});

test('only a six-member power recipient spends the death summon rolls', () => {
  const { a, v, b, notes, draws, summon } = field({ count: 6 });
  b.kill(v, a);
  assert.equal(notes().length, 0);
  assert.equal(draws(), 0);
  b.retreat(a);
  assert.equal(draws(), 0);
  assert.ok(b.redeploy(a, { free: true }));
  b.kill(a);
  assert.equal(notes().length, 1);
  assert.equal(draws(), 2);
  summon();
  assert.equal(notes().length, 2);
  assert.equal(draws(), 4);
  assert.equal(b.errorCount, 0);
  const lower = field();
  lower.b.kill(lower.a);
  assert.equal(lower.draws(), 0);
});

test('the six-member death summon consumes no roll at cap, and a dead note frees its slot', () => {
  const { a, b, summon, notes, draws } = field({ count: 6 });
  for (let i = 0; i < 20; i++) summon();
  assert.equal(notes().length, 20);
  assert.equal(draws(), 40);
  b.kill(a);
  assert.equal(draws(), 40);
  b.kill(notes()[0]);
  summon();
  assert.equal(draws(), 42);
  assert.equal(notes().length, 20);
  assert.equal(b.errorCount, 0);
});

test('legacy waves still summon for a nonmember ally death', () => {
  const { b, v, notes } = field({ count: 6, round: 14 });
  b.kill(v);
  assert.equal(notes().length, 1);
});

test('neutral notes and choruses rank after characters while blocker and taunt still win', () => {
  for (const count of [3, 6]) {
    const { b, a, summon, renew } = field({ count });
    b.rng = () => 0;
    const note = summon();
    const ordinary = { kind: 'token', s: { taunt: 0 }, aggroSeq: a.aggroSeq + 0.5 };
    assert.ok(note.aggroSeq > ordinary.aggroSeq);
    const first = enemy => sortAllyTargets(enemy, [a, note, ordinary])[0];
    assert.equal(first({}) === ordinary, true);
    assert.equal(first({ blockedBy: note }) === note, true);
    assert.equal(first({ blockedBy: note, profile: { blockFree: true } }) === ordinary, true);
    b.addBuff(note, { key: 'taunt', mods: { taunt: 1 } });
    assert.equal(first({}) === note, true);
    b.removeBuff(note, 'taunt');
    renew(a);
    assert.equal(first({}) === a, true);
    b.kill(note);
    assert.equal(sortAllyTargets({}, [summon(), a])[0] === a, true);
    assert.equal(b.errorCount, 0);
  }
});

test('other rounds retain the deployment ordering of summons', () => {
  const { a, summon } = field({ round: 14 });
  const note = summon();
  assert.equal(sortAllyTargets({}, [a, note])[0] === note, true);
});
