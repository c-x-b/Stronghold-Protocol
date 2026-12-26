import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

after(resetData);
const mage = 'enemy_1191_krgrg_2';
const bug = 'enemy_1067_snslime_2';
const cases = [[mage, 37, 1200, 'arts'], [bug, 31, 740, 'phys']];
const wall = chessRec({ id: 'wall', stats: { maxHp: 10000, def: 0, res: 0, atk: 0, blockCnt: 1 }, skill: null });

function field(key, { version = 'act3autochess@V3_1_1', custom, ...opts } = {}) {
  const raw = getVersionData(version);
  const h = makeBattle({ data: { ...raw, chess: { wall } }, modeId: 'mode_multi_abyss', round: 12,
    autoFinish: false, content: 'generic', extraContent: [enemies], ...opts,
    units: [5, 8].map((col, i) => ({ uid: i + 1, row: 10, col, chessId: 'wall' })) });
  const { b } = h;
  b.start();
  const u = h.unit(1), v = h.unit(2);
  u.atkCd = v.atkCd = 999;
  const spawn = (id = key, x = 5) => {
    const e = b.spawnEnemy(id, { pos: [10, x], mods: { speedMul: 0 }, _scheduled: true, inTotal: true,
      ...(custom ? { def: { ...raw.enemies[id] } } : {}) });
    e.atkCd = 999;
    return e;
  };
  const e = spawn();
  b._checkBlock(e);
  const hits = [];
  b.on('damaged', ({ source, target, amount, dmg }) => {
    if (source?.side === 'enemy') hits.push([b.tickCount, source.id, target.id, amount, dmg.type]);
  });
  const check = () => { assert.equal(b.errorCount, 0); h.invariants(); };
  return { ...h, u, v, e, spawn, hits, check };
}

test('stationary ice projectiles hit once at their Q32 lifetime and retain their death position', () => {
  for (const [key, n, amount, type] of cases) {
    const { b, e, u, step, hits, check } = field(key);
    assert.equal(e.blockedBy, u);
    b.applyStatus(e, 'stun', { duration: 3 });
    b.kill(e, u);
    assert.equal(e.blockedBy, null);
    e.x = 9;
    step(n - 1);
    assert.deepEqual(hits, []);
    step();
    assert.deepEqual(hits, [[n - 1, e.id, u.id, amount, type]]);
    step(n);
    assert.equal(hits.length, 1);
    check();
  }
});

test('each explosion selects the live occupants at arrival, after its killer has left', () => {
  for (const [key, n, amount, type] of cases) {
    const { b, e, u, v, hits, step, check } = field(key);
    b.kill(e, u);
    step(n - 1);
    b.kill(u);
    assert.ok(b.moveRedeploy(v, 10, 6));
    step();
    assert.deepEqual(hits, [[n - 1, e.id, v.id, amount, type]]);
    check();
  }
});

test('a new deployment in the blast is eligible, with no stale target from launch', () => {
  for (const [key, n] of cases) {
    const { b, e, u, hits, step, check } = field(key);
    b.kill(e);
    b.retreat(u);
    step(n - 1);
    assert.ok(b.redeploy(u, { free: true }));
    step();
    assert.equal(hits.length, 1);
    assert.ok(u.s.flags.cold && u.hp < u.s.maxHp);
    check();
  }
});

test('creation during a step starts at age zero and cannot reorder ordinary projectile arrivals', () => {
  for (const [key, n] of cases) {
    const { b, e, hits, step, check } = field(key);
    const order = [];
    b.on('projectileStep', ({ projectile }) => order.push(projectile.visual));
    b.after(0, () => b.kill(e));
    for (const visual of ['arrow', 'bolt']) b.projectiles.add({ visual, speed: 0 });
    step(n);
    assert.deepEqual(order, ['arrow', 'bolt']);
    assert.equal(hits.length, 0);
    step();
    assert.equal(hits[0][0], n);
    check();
  }
});

test('silence at death or a leak creates no delayed explosion', () => {
  for (const [key, n] of cases) for (const leak of [false, true]) {
    const { b, e, hits, step, check } = field(key);
    if (leak) b.leak(e);
    else {
      b.applyStatus(e, 'silence', { duration: 0.1 });
      assert.ok(e.s.flags.silence);
      b.kill(e);
    }
    step(n + 2);
    assert.deepEqual(hits, []);
    check();
  }
});

test('other rulesets, replacement records and the ordinary grades keep their immediate explosion', () => {
  for (const [key] of cases) for (const opts of [{ version: 'act3autochess@V3_1' }, { version: 'act3autochess@V3_1_2' },
    { modeId: 'mode_multi_normal' }, { round: 14 }, { kind: 'unite' }, { custom: true }, { ordinary: true }]) {
    const { b, e, hits, check } = field(opts.ordinary ? key.slice(0, -2) : key, opts);
    b.kill(e);
    assert.equal(hits.length, 1);
    check();
  }
});

test('moving out is safe but a token entering the circle can be hit', () => {
  for (const [key, n] of cases) {
    const { b, e, u, step, hits, check } = field(key);
    b.kill(e);
    step(n - 1);
    assert.ok(b.moveRedeploy(u, 10, 2));
    const token = b.spawnToken(u, 'token_test', 10, 5, { def: { id: 'token_test', stats: { maxHp: 5000, atk: 0, blockCnt: 0 } } });
    assert.ok(token);
    step();
    assert.deepEqual(hits.map(hit => hit[2]), [token.id]);
    assert.ok(token.s.flags.cold && !u.s.flags.cold);
    check();
  }
});
