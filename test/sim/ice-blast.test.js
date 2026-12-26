import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

after(resetData);
const guard = 'enemy_1191_krgrg';
const mage = 'enemy_1191_krgrg_2';
const bug = 'enemy_1067_snslime_2';
const cases = [[guard, 37, 780, 'arts'], [mage, 37, 1200, 'arts'], [bug, 31, 740, 'phys']];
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

test('other rulesets, replacement records and the ordinary bug keep their immediate explosion', () => {
  for (const [key] of cases) for (const opts of [{ version: 'act3autochess@V3_1' }, { version: 'act3autochess@V3_1_2' },
    { modeId: 'mode_multi_normal' }, { round: 14 }, { kind: 'unite' }, { custom: true }, ...(key === bug ? [{ ordinary: true }] : [])]) {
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

test('the mage hits both ground sides once with arts and one cold; the bug only hits opponents', () => {
  for (const [key, n, amount, type] of cases) {
    const { b, e, u, spawn, step, hits, check } = field(key);
    const enemy = spawn('enemy_1046_agent', 6);
    const statuses = [];
    b.on('statusApplied', ({ source, target, status, duration }) => {
      if (source === e) statuses.push([target.id, status, duration]);
    });
    b.kill(e, u);
    step(n);
    const expected = [[n - 1, e.id, u.id, amount, type]];
    if (key !== bug) expected.push([n - 1, e.id, enemy.id, amount * 0.6, 'arts']); // RES 40
    assert.deepEqual(hits, expected);
    assert.deepEqual(statuses, expected.map(hit => [hit[2], 'cold', key !== bug ? 5 : 10]));
    assert.ok(!u.s.flags.freeze && !enemy.s.flags.freeze);
    check();
  }
});

test('a second cold can freeze either side, respecting immunity and resolving before damage', () => {
  for (const key of [guard, mage]) for (const immune of [false, true]) {
    const { b, e, u, spawn, step, check } = field(key);
    const enemy = spawn('enemy_1046_agent', 6);
    for (const t of [enemy, u]) {
      if (immune) t.def = { ...t.def, immune: new Set(['frozen']) };
      b.applyStatus(t, 'cold', { duration: 3 });
    }
    const seen = [];
    b.on('damaged', ({ source, target }) => {
      if (source === e) seen.push(!!target.s.flags.freeze);
    });
    b.kill(e);
    step(37);
    assert.deepEqual(seen, [!immune, !immune]);
    assert.equal(!!enemy.s.flags.cold, immune);
    check();
  }
});

test('the 1.65 circle touches regular operators at 1.9 and enemies at 1.75', () => {
  for (const delta of [0, 0.001]) {
    const { b, e, u, v, step, spawn, hits, check } = field(mage);
    e.x = u.x + 1.9 + delta;
    const other = spawn('enemy_1046_agent', e.x + 1.75 + delta);
    b.addBuff(u, { key: 'camouflage', flags: { camou: true } });
    b.retreat(v);
    b.kill(e);
    step(37);
    assert.deepEqual(hits.map(h => h[2]), delta ? [] : [u.id, other.id]);
    check();
  }
});

test('flying, untargetable and protected units are skipped; a ground death can chain only once', () => {
  for (const key of [guard, mage]) for (const flag of ['flying', 'untargetable', 'invulnerable']) {
    const { b, e, u, spawn, hits, step, check } = field(key);
    const enemy = spawn('enemy_1046_agent', 6);
    for (const t of [u, enemy]) {
      if (flag === 'flying') { t.motion = 'FLY'; t.markDirty(); }
      else b.addBuff(t, { key: 'hidden', flags: { [flag]: true } });
    }
    b.kill(e);
    step(37);
    assert.deepEqual(hits, []);
    assert.ok(!u.s.flags.cold && !enemy.s.flags.cold);
    check();
  }
  const { b, e, u, spawn, step, hits, check } = field(mage);
  const other = spawn(mage, 6);
  other.hp = 1;
  const killers = [];
  b.on('death', ({ unit, killer }) => { if (unit === other) killers.push(killer?.id); });
  b.kill(e, u);
  step(37);
  assert.deepEqual(killers, [e.id]);
  step(36);
  assert.equal(hits.length, 2);
  step(40);
  assert.deepEqual(hits.map(h => h.slice(0, 3)), [[36, e.id, u.id], [36, e.id, other.id], [73, other.id, u.id]]);
  assert.ok(u.s.flags.freeze);
  check();
});

test('a replacement life cannot take the old hit when cold triggers retreat', () => {
  const { b, e, u, hits, step, check } = field(mage);
  b.on('statusApplied', ({ target, status }) => {
    if (target !== u || status !== 'cold') return;
    b.retreat(u);
    b.redeploy(u, { free: true });
  });
  b.kill(e);
  step(37);
  assert.ok(u.alive && !u.s.flags.cold && !u.s.flags.freeze);
  assert.deepEqual(hits, []);
  check();
});

test('releasing the guard or removing it without a kill does not create a blast', () => {
  const { b, e, u, hits, step, check } = field(guard);
  b.releaseBlocked(u);
  e.x = 6;
  step(40);
  assert.equal(e.alive, true);
  assert.deepEqual(hits, []);
  b.retreat(e, { reason: 'expired' });
  step(40);
  assert.deepEqual(hits, []);
  check();
});
