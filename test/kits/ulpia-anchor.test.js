import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ dir = 'RIGHT', grade = 'a', version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const col = dir === 'RIGHT' ? 3 : 7;
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 12, autoFinish: false,
    units: [{ uid: 1, row: 10, col, chessId: 'chess_char_5_10_' + grade, skillIndex: 2, dir }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.atkCd = 999;
  u.skill.opReadyAt = Infinity;
  const hits = [], launches = [], fx = b.fx.bind(b);
  b.fx = (key, p) => {
    if (key === 'anchor' && p.id === u.id) launches.push([b.tickCount, p.dur]);
    fx(key, p);
  };
  const enemy = d => h.spawn('enemy_1046_agent', { pos: [10, col + (dir === 'RIGHT' ? d : -d)],
    mods: { hpMul: 100, speedMul: 0, atkMul: 0 } });
  b.on('damaged', c => { if (c.source === u && c.dmg.tags.includes('anchor')) hits.push([b.tickCount, c.target.id]); });
  const cast = () => {
    b._buildEnemyIndex();
    assert.ok(u.skill.activate('test', { free: true }));
    assert.ok(u.s.flags.invulnerable && u.s.flags.noBlock);
    return u.mem.ulpiaAnchor.stop;
  };
  return { ...h, u, cast, enemy, launches, hits };
}

test('Ulpianus S3 throws on frame thirteen in either facing and waits two more frames per tile', () => {
  for (const grade of ['a', 'b']) for (const dir of ['LEFT', 'RIGHT']) {
    const { b, u, cast, step, enemy, launches, hits } = field({ grade, dir });
    b.addBuff(u, { key: 'speed', mods: { aspd: 100 } });
    const e = enemy(2);
    assert.equal(cast(), 2);
    step(13);
    assert.deepEqual(launches, []);
    step();
    assert.deepEqual(launches, [[13, 2 / 15]]);
    step(3);
    assert.deepEqual(hits, []);
    assert.ok(u.s.flags.invulnerable && u.s.flags.noBlock);
    step();
    assert.deepEqual(hits, [[17, e.id]]);
    assert.ok(u.skill.active && !u.s.flags.invulnerable && !u.s.flags.noBlock);
    assert.equal(b.errorCount, 0);
  }
});

test('an in-place throw releases the block immediately; obstacle and maximum stops retain the same launch time', () => {
  for (const stop of [0, 2, 6]) {
    const { b, u, cast, step, enemy, launches } = field();
    const e = stop === 0 ? enemy(0) : null;
    if (e) assert.ok(b._checkBlock(e));
    if (stop === 2) b.grid.setObstacle(10, 6, true);
    assert.equal(cast(), stop);
    if (e) assert.ok(!e.blockedBy);
    step(13 + stop * 2);
    assert.ok(!u.skill.active && u.s.flags.invulnerable);
    step();
    assert.ok(u.skill.active);
    assert.deepEqual(launches, [[13, stop / 15]]);
    assert.equal(b.errorCount, 0);
  }
});

test('a replacement life cannot release the old anchor', () => {
  const { b, u, cast, step, enemy, launches, hits } = field();
  enemy(2);
  cast();
  step(12);
  b.retreat(u);
  assert.ok(b.redeploy(u, { free: true }));
  step(10);
  assert.deepEqual(launches, []);
  assert.deepEqual(hits, []);
  assert.ok(!u.s.flags.invulnerable && !u.s.flags.noBlock);
  assert.equal(b.errorCount, 0);
});

test('other waves keep the sixteen-frame throw', () => {
  for (const opts of [{ round: 14 }, { version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }]) {
    const { enemy, cast, step, launches, hits } = field(opts);
    const e = enemy(2);
    cast();
    step(21);
    assert.deepEqual(launches, [[16, 2 / 15]]);
    assert.deepEqual(hits, [[20, e.id]]);
  }
});

test('an earlier flyer cannot stop the anchor and airborne bystanders escape its ground blast', () => {
  const { b, enemy, cast, hits, step } = field();
  const near = enemy(1), high = enemy(3), ground = enemy(3);
  near.motion = high.motion = 'FLY';
  assert.equal(cast(), 3);
  step(20);
  assert.deepEqual(hits, [[19, ground.id]]);
  assert.ok(!high.findBuff('stun') && ground.findBuff('stun'));
  assert.equal(b.errorCount, 0);
});

test('the stop stays locked while each enemy’s motion is read again on arrival', () => {
  const { b, enemy, cast, hits, step } = field();
  const up = enemy(2), down = enemy(2);
  down.motion = 'FLY';
  assert.equal(cast(), 2);
  step(14);
  b.addBuff(up, { key: 'rise', flags: { levitate: true } });
  b.addBuff(down, { key: 'land', flags: { groundbind: true } });
  step(4);
  assert.deepEqual(hits, [[17, down.id]]);
  assert.ok(!up.findBuff('stun') && down.findBuff('stun'));
  assert.equal(b.errorCount, 0);
});

test('an in-place anchor also filters flyers, leaving earlier versions unchanged', () => {
  for (const round of [12, 14]) {
    const { b, u, enemy, cast, hits, step } = field({ round });
    const ground = enemy(0), high = enemy(0);
    high.motion = 'FLY';
    assert.ok(b._checkBlock(ground));
    assert.equal(ground.blockedBy, u);
    assert.equal(cast(), 0);
    step(17);
    assert.deepEqual(hits.map(h => h[1]), round === 12 ? [ground.id] : [ground.id, high.id]);
  }
  const { enemy, cast } = field({ round: 14 });
  enemy(1).motion = 'FLY';
  enemy(3);
  assert.equal(cast(), 1);
});
