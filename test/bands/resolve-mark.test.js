import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

const tag = 'eff_band12';
function field({ mark = 1, items = [], startDead = true, bonds = {}, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const raw = getVersionData(version);
  const data = startDead ? raw : { ...raw, effects: { ...raw.effects, [tag]: {
    ...raw.effects[tag], buffs: raw.effects[tag].buffs.map(v => ({ ...v, bb: { ...v.bb, start_dead: 0 } })),
  } } };
  setGameData(data);
  const units = [1, 2].map(uid => ({ uid, kind: 'chess', row: 10, col: uid + 2, dir: 'LEFT',
    chessId: 'chess_char_3_12_a', skillIndex: 1, items: uid === 1 ? items : [] }));
  const players = [{ playerId: 'p1', side: 'L', seat: 0, units, bonds,
    commandMarks: mark ? [{ id: 1, uid: mark, tag }] : [] }];
  const h = makeBattle({ data, players, round: 9, modeId: 'mode_multi_abyss', autoFinish: false, ...opts });
  const { b } = h;
  const log = [];
  for (const name of ['death', 'deploy']) b.on(name, c => {
    if (!c.initial && !c.move) log.push([name, b.tickCount, c.unit.uid]);
  }, { priority: 100 });
  b.start();
  return { ...h, u: h.unit(1), twin: h.unit(2), log };
}

test('the marked UID rebuilds once in its next personal update after normal mode begins', () => {
  const { b, u, twin, step, log } = field();
  const life = u._lifeSeq, other = twin._lifeSeq;
  assert.deepEqual(log, []);
  step(14);
  assert.ok(b.relocate(u, 11, 5));
  step();
  assert.deepEqual(log, []);
  assert.equal(u._lifeSeq, life);
  b.addBuff(u, { key: 'late-order', onTick: () => log.push(['buff', b.tickCount, u.uid]) });
  step();
  assert.deepEqual(log, [['buff', 15, 1], ['death', 15, 1], ['deploy', 15, 1]]);
  assert.notEqual(u._lifeSeq, life);
  assert.equal(twin._lifeSeq, other);
  assert.deepEqual([u.tileR, u.tileC, u.dir], [11, 5, 'LEFT']);
  step(10);
  assert.equal(log.length, 3);
  assert.equal(b.errorCount, 0);
});

test('a missing mark, withdrawal or replacement before late enable cannot rebuild a new life', () => {
  for (const action of ['absent', 'before', 'after', 'replacement']) {
    const { u, b, step, log } = field({ mark: action === 'absent' ? 0 : 1 });
    step(14);
    if (action === 'before') b.retreat(u);
    step();
    if (action === 'after' || action === 'replacement') b.retreat(u);
    if (action === 'replacement') assert.ok(b.redeploy(u, { free: true }));
    const n = log.length;
    step(3);
    assert.equal(log.length, n);
    assert.equal(u.alive, action === 'absent' || action === 'replacement');
    assert.equal(b.errorCount, 0);
  }
});

test('legacy fields still execute the mark at battle start', () => {
  for (const opts of [{ modeId: 'mode_single_18' }, { round: 14 }, { version: 'act3autochess@V3_1' }]) {
    const { log } = field(opts);
    assert.deepEqual(log, [['death', 0, 1], ['deploy', 0, 1]]);
  }
});

test('only two command revives remain, with or without a completed opening rebuild', () => {
  for (const which of ['opening', 'cancel', 'no-start']) {
    const { b, u, twin, step, log } = field({ startDead: which !== 'no-start' });
    step(15);
    if (which === 'cancel') {
      b.retreat(u);
      assert.ok(b.redeploy(u, { free: true }));
    }
    step();
    assert.equal(log.length, which === 'no-start' ? 0 : 2);
    b.releaseBlocked(u);
    assert.ok(b.moveRedeploy(u, 11, 4));
    assert.ok(b.relocate(twin, 10, 3));
    b.kill(twin);
    assert.equal(twin.alive, false);
    const dp = b.players[0].dp;
    for (const alive of [true, true, false]) {
      b.kill(u);
      assert.equal(u.alive, alive);
      assert.equal(b.players[0].dp, dp);
    }
    assert.equal(b.errorCount, 0);
  }
});

test('an item taking the opening does not convert that rebuild into a reserve charge', () => {
  const { b, u, step } = field({ items: ['chess_item_4_08_e_a'] });
  const by = [];
  b.on('death', c => { if (c.unit === u) by.push(c.revivedBy); }, { priority: -100 });
  step(16);
  for (let i = 0; i < 3; i++) b.kill(u);
  assert.deepEqual(by, ['item', 'command', 'command', undefined]);
  assert.ok(!u.alive);
  assert.equal(b.errorCount, 0);
});

test('an available command answers before Indomitable can queue a deployment', () => {
  const { b, u, step } = field({ bonds: { indomShip: { count: 2, layers: 100, active: true, tier: 1 } } });
  b.rng = () => 0;
  step(16);
  for (let i = 0; i < 2; i++) {
    b.kill(u);
    assert.ok(u.alive && !u.mem.indomPending);
  }
  b.kill(u);
  assert.ok(!u.alive && u.mem.indomPending);
  assert.equal(b.errorCount, 0);
});
