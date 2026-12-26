import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', skillIndex = 0, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const raw = getVersionData(version);
  const ally = chessRec({ id: 'ally', skill: { duration: 10, spType: 'INCREASE_WHEN_ATTACK' } });
  const data = { ...raw, chess: { ...raw.chess, ally } };
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 12, autoFinish: false, hooks: [],
    units: [
      { uid: 1, chessId: 'chess_char_4_26_' + grade, row: 10, col: 4, dir: 'RIGHT', skillIndex },
      { uid: 2, chessId: 'ally', row: 10, col: 5 },
      { uid: 3, chessId: 'ally', row: 11, col: 5 },
    ], ...opts });
  const { b, unit } = h;
  b.start();
  const u = unit(1), a = unit(2), v = unit(3);
  assert.ok(a.skill.activate('test', { free: true }));
  assert.ok(a.skill.active && a.skill.isTimed);
  u.skill.setSpTotal(0);
  const events = [];
  for (const op of [u, a, v]) {
    const gain = op.skill.gainSp.bind(op.skill);
    op.skill.gainSp = (n, reason, ...args) => {
      if (reason === 'talent') events.push([op.uid, n]);
      return gain(n, reason, ...args);
    };
  }
  const finish = (pick = 0, leak = false) => {
    const e = h.spawn('enemy_1046_agent', { pos: [10, 6] });
    b.rng.pick = list => {
      if (list.length) events.push(list.map(t => t.uid));
      return list[pick];
    };
    if (leak) b.leak(e);
    else b.kill(e);
    assert.equal(b.errorCount, 0);
  };
  return { ...h, finish, u, a, v, events };
}

test('Warfarin rolls among selectable teammates before the recipient checks its own SP lock', () => {
  for (const grade of ['a', 'b']) for (const skillIndex of [0, 1]) {
    const { finish, events, u, a, v } = field({ grade, skillIndex });
    finish();
    assert.deepEqual(events, [[1, 2], [2, 3], [2, 2]]);
    assert.deepEqual([u.skill.spTotal, a.skill.spTotal, v.skill.spTotal], [2, 0, 0]);
    finish(1);
    assert.deepEqual(events.slice(3), [[1, 2], [2, 3], [3, 2]]);
    assert.equal(v.skill.spTotal, 2);
  }
});

test('a single locked candidate is selected once, while isolation, leaks and departure remove opportunities', () => {
  const { b, finish, events, u, a, v } = field();
  b.retreat(v);
  finish();
  assert.deepEqual(events, [[1, 2], [2], [2, 2]]);
  b.addBuff(a, { key: 'test', flags: { isolated: true } });
  finish();
  assert.deepEqual(events.slice(3), [[1, 2]]);
  finish(0, true);
  b.retreat(u);
  finish();
  assert.equal(events.length, 4);
});

test('a full or SP-blocked target never causes a reroll', () => {
  for (const full of [false, true]) {
    const { b, finish, events, v } = field();
    if (full) v.skill.setSpTotal(v.skill.spCost);
    else b.addBuff(v, { key: 'test', flags: { noSp: true } });
    const sp = v.skill.spTotal;
    finish(1);
    assert.deepEqual(events, [[1, 2], [2, 3], [3, 2]]);
    assert.equal(v.skill.spTotal, sp);
  }
});

test('other boards and borrowed allies retain the timed-skill filter', () => {
  for (const opts of [{ modeId: 'mode_multi_normal' }, { round: 14 }, { version: 'act3autochess@V3_1' }, { borrowed: true }]) {
    const { finish, a, events } = field(opts);
    if (opts.borrowed) a.def = { ...a.def, standInFor: 'other' };
    finish();
    assert.deepEqual(events, [[1, 2], [3], [3, 2]]);
  }
});
