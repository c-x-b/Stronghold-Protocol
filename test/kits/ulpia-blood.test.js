import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

const blood = 'ulpia:blood';
const hunter = 'chess_char_5_10_a';
const skadi = 'chess_char_3_11_a';

function field({ reverse = false, victim = skadi, potential = 1, ...opts } = {}) {
  const raw = getVersionData('act3autochess@V3_1_1');
  setGameData(raw);
  const units = [
    { uid: 1, chessId: skadi, row: 10, col: reverse ? 5 : 3, dir: reverse ? 'LEFT' : 'RIGHT' },
    { uid: 2, chessId: hunter, row: 10, col: reverse ? 3 : 5, dir: reverse ? 'RIGHT' : 'LEFT', potential },
    { uid: 3, chessId: victim, row: 10, col: 4, dir: 'UP' },
  ];
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, autoFinish: false,
    units, bonds: { egirShip: { count: 3, active: true, layers: 0 } }, ...opts });
  const { b, unit } = h;
  const marks = [];
  b.on('damaged', ({ target, credit, dmg }) => {
    if (dmg.tags.includes('bond:egir:devour')) marks.push([target.uid, credit.uid, target.hp]);
  });
  b.start();
  return { ...h, a: unit(1), u: unit(2), t: unit(3), marks };
}

function prepare(h, hp = 7973) {
  h.step(15);
  h.b.addBuff(h.t, { key: 'capacity', mods: { hpFlat: 12000 } });
  assert.ok(h.t.s.maxHp >= hp);
  h.t.hp = hp;
  return h;
}

test('only the lethal Aegir mark gives its own Ulpianus blood', () => {
  const { b, marks, u, t, step } = prepare(field());
  const before = u.s.atk;
  assert.ok(!u.findBuff(blood));
  step();
  assert.deepEqual(marks, [[3, 1, 3193], [3, 2, 0]]);
  assert.equal(t.alive, false);
  assert.equal(u.findBuff(blood).stacks, 1);
  assert.ok(Math.abs(u.s.atk - before - 30 * 1.16) < 1e-8);
  assert.equal(b.errorCount, 0);
  for (const [opts, hp] of [[{ reverse: true }, 7973], [{}, 100], [{}, 11000], [{ victim: 'chess_char_3_23_a' }, 7973]]) {
    const h = prepare(field(opts), hp);
    h.step();
    assert.ok(!h.u.findBuff(blood));
    if (opts.victim) assert.equal(h.t.form, 'doll');
    assert.equal(h.b.errorCount, 0);
  }
});

test('a saved, withdrawn or superseded devour is not the confirmed kill', () => {
  for (const action of ['fatal', 'rescue', 'retreat', 'replace', 'nested', 'gone', 'newSource']) {
    const { b, u, a, t, step } = prepare(field());
    if (action === 'fatal') b.on('fatal', c => { if (c.unit === t) c.prevented = true; });
    b.on('kill', ({ victim, killer }) => {
      if (victim !== t || killer !== u) return;
      if (action === 'rescue') t.hp = 1;
      if (action === 'nested') b.kill(t, a);
      if (action === 'retreat' || action === 'replace') b.retreat(t);
      if (action === 'replace') b.redeploy(t, { free: true });
      if (action === 'gone' || action === 'newSource') b.retreat(u);
      if (action === 'newSource') b.redeploy(u, { free: true });
    });
    step();
    assert.ok(!u.findBuff(blood), action);
    if (action === 'replace' || action === 'rescue' || action === 'fatal') assert.ok(t.alive);
    if (action === 'newSource') assert.ok(u.alive);
    assert.equal(b.errorCount, 0);
  }
});

test('friendly loss and other waves carry no mark credit, enemy kills retain both caps', () => {
  for (const potential of [1, 5]) {
    const { b, u, t, spawn } = field({ potential, bonds: {} });
    b.dealHPLose({ source: t, credit: u, target: t, amount: 50000, type: 'phys' });
    assert.ok(!u.findBuff(blood));
    for (let i = 0; i < 11; i++) b.kill(spawn('enemy_1251_lysyta'), u);
    assert.equal(u.findBuff(blood).stacks, potential === 1 ? 9 : 10);
    assert.equal(b.errorCount, 0);
  }
  for (const opts of [{ round: 14 }, { modeId: 'mode_single_18' }]) {
    const { b, u, t } = field({ ...opts, bonds: {} });
    b.dealHPLose({ source: t, credit: u, target: t, amount: 50000, type: 'phys', tags: ['bond:egir:devour'] });
    assert.ok(!u.findBuff(blood));
  }
});

const shared = (a, u) => a.findBuff('ulpia:bloodShare:' + u.id)?.stacks ?? 0;
const feed = (h, u, n) => {
  for (let i = 0; i < n; i++) h.b.kill(h.spawn('enemy_1251_lysyta'), u);
};

test('a later hunter reads existing blood on updates 2, 32, 62 without inheriting another hunter’s mark', () => {
  const h = field({ bonds: {} });
  const { b, u, a, t, step } = h;
  b.addBuff(a, { key: 'bond:egir:devour', mods: { atkFinal: 594 } });
  b.retreat(t);
  feed(h, u, 1);
  assert.ok(b.redeploy(t, { free: true }));
  const before = t.s.atk, hp = t.s.maxHp;
  step();
  assert.equal(shared(t, u), 0);
  step();
  assert.equal(shared(t, u), 1);
  assert.ok(Math.abs(t.s.atk - before - 15 * 2.16) < 1e-8);
  assert.equal(t.s.maxHp, hp + 60);
  assert.ok(!t.findBuff('bond:egir:devour'));
  feed(h, u, 3);
  step(29);
  assert.equal(shared(t, u), 1);
  assert.ok(b.moveRedeploy(u, 11, 5));
  b.releaseBlocked(t);
  step();
  assert.equal(shared(t, u), 4);
  feed(h, u, 10);
  step(30);
  assert.equal(shared(t, u), 9);
  step(30);
  assert.equal(shared(t, u), 9);
  b.retreat(u);
  assert.equal(shared(t, u), 0);
  assert.ok(b.redeploy(u, { free: true }));
  feed(h, u, 1);
  step();
  assert.equal(shared(t, u), 0);
  step();
  assert.equal(shared(t, u), 1);
  assert.equal(b.errorCount, 0);
});

test('sources grant independent stacks, excluding the main talent and the bard', () => {
  const h = field({ bonds: {}, units: [hunter, hunter, skadi, 'chess_char_6_03_a', 'chess_char_2_23_a']
    .map((chessId, i) => ({ uid: i + 1, row: 10, col: 2 + i, chessId })) });
  const { a, u, t, b, step, unit } = h;
  feed(h, a, 2);
  feed(h, u, 3);
  step(31);
  for (const source of [a, u]) {
    for (const invalid of [a, u, unit(4)]) assert.equal(shared(invalid, source), 0);
  }
  for (const ally of [t, unit(5)]) assert.deepEqual([shared(ally, a), shared(ally, u)], [2, 3]);
  b.retreat(a);
  assert.deepEqual([shared(t, a), shared(t, u)], [0, 3]);
  b.retreat(t);
  assert.ok(b.redeploy(t, { free: true }));
  step();
  assert.equal(shared(t, u), 0);
  step();
  assert.equal(shared(t, u), 3);
  assert.equal(b.errorCount, 0);
});

test('outside regulation sharing stays immediate', () => {
  const h = field({ round: 14, bonds: {} });
  feed(h, h.u, 1);
  assert.equal(h.t.findBuff('ulpia:bloodShare').stacks, 1);
  assert.equal(shared(h.t, h.u), 0);
});
