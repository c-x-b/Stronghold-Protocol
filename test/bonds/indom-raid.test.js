import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ version = 'act3autochess@V3_1_1', tier = 2, ranged = false, ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 12, autoFinish: false,
    units: [1, 2, 3].map(uid => ({ uid, row: 12 - uid, col: 4, skillIndex: 1,
      chessId: ranged && uid === 1 ? 'chess_char_1_07_a' : 'chess_char_3_12_b' })),
    bonds: { raidShip: { active: true, count: 2, tier: 1, layers: 1 },
      indomShip: { active: true, count: tier + 1, tier, layers: 225 } }, ...opts });
  const { b } = h;
  b.start();
  const calls = [], jumps = [];
  b.on('death', ({ reason, unit }) => { if (reason === 'raid') jumps.push(unit.uid); }, { priority: 100 });
  const [a, c, d] = [1, 2, 3].map(h.unit);
  for (const u of [a, c, d]) {
    u.skill.opReadyAt = Infinity;
    u.skill.setSpTotal(0);
    const gainSp = u.skill.gainSp.bind(u.skill);
    u.skill.gainSp = (n, reason, ...rest) => {
      if (reason === 'bond') calls.push([u.uid, n]);
      return gainSp(n, reason, ...rest);
    };
  }
  function run() {
    a.skill.setSpTotal(a.skill.spCost);
    h.spawn('enemy_1046_agent', { pos: [11, 8], mods: { speedMul: 0, hpMul: 100 } });
    h.step(16);
    h.invariants();
    assert.equal(b.errorCount, 0);
  }
  return { b, a, c, d, calls, jumps, run };
}

test('a Raid exit can ready a second jumper, each old owner finishes once before the next landing', () => {
  const { b, a, c, d, calls, jumps, run } = field();
  c.skill.setSpTotal(c.skill.spCost - 5);
  const lives = [a._lifeSeq, c._lifeSeq];
  const seen = [];
  b.on('spGain', ({ unit, reason }) => {
    if (unit === d && reason === 'bond') seen.push([a.alive, c.alive]);
  });
  run();
  assert.deepEqual(jumps, [1, 2]);
  assert.deepEqual(calls, [[2, 5], [3, 5], [1, 5], [3, 5]]);
  assert.deepEqual(seen, [[false, true], [true, false]]);
  assert.equal(d.skill.sp, 10);
  assert.ok(a.skill.ready && c.skill.ready);
  assert.ok(a._lifeSeq !== lives[0] && c._lifeSeq !== lives[1]);
});

test('a failed Raid landing falls back home without a second finish or a lowland roll', () => {
  const { b, a, c, d, calls, jumps, run } = field();
  const redeploy = b.redeploy.bind(b);
  let refused = 0;
  b.redeploy = (u, options) => {
    if (u === a && options.tile) { refused++; return false; }
    return redeploy(u, options);
  };
  b.addBuff(c, { key: 'locked', flags: { noSp: true } });
  run();
  assert.equal(refused, 1);
  assert.deepEqual(jumps, [1]);
  assert.deepEqual(calls, [[2, 5], [3, 5]]);
  assert.deepEqual([a.tileR, a.tileC, c.skill.sp, d.skill.sp], [11, 4, 0, 5]);
  assert.ok(a.skill.ready && !a.mem.indomPending);
});

test('moves are silent and same-tick Raid reentry cannot give the outgoing holder five or roll lowland', () => {
  const { b, a, c, d, calls } = field();
  let rolls = 0;
  b.rng = () => { rolls++; return 0; };
  assert.ok(b.moveRedeploy(a, 11, 3));
  assert.deepEqual(calls, []);
  a.skill.setSpTotal(3);
  c.skill.setSpTotal(c.skill.spCost);
  b.on('death', ({ unit }) => {
    if (unit === a) b.redeploy(a, { free: true, keepSp: true });
  }, { priority: 14 });
  b.retreat(a, { reason: 'raid' });
  assert.ok(a.alive && c.skill.ready);
  assert.deepEqual([a.skill.sp, d.skill.sp, rolls], [3, 5, 0]);
  assert.deepEqual(calls, [[2, 5], [3, 5]]);
  assert.equal(b.errorCount, 0);
});

test('a Raid exit needs the three-member tier, melee position and the current regulation ruleset', () => {
  for (const opts of [{ tier: 1 }, { ranged: true }, { round: 14 }, { modeId: 'mode_multi_normal' },
    { version: 'act3autochess@V3_1' }]) {
    const { b, a, calls } = field(opts);
    b.retreat(a, { reason: 'raid' });
    assert.deepEqual(calls, []);
    assert.equal(b.errorCount, 0);
  }
});

test('a borrowed skill or stand-in does not activate the new Raid exit', () => {
  for (const borrowed of [false, true]) {
    const { b, a, calls } = field();
    if (borrowed) a.skill.id = 'skchr_ethan_1';
    else a.def = { ...a.def, standInFor: a.def.charId };
    b.retreat(a, { reason: 'raid' });
    assert.deepEqual(calls, []);
    assert.equal(b.errorCount, 0);
  }
});
