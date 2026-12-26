import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ version = 'act3autochess@V3_1_1', grade = 'a', fresh = true, ...opts } = {}) {
  const d = getVersionData(version);
  setGameData(d);
  const h = makeBattle({ data: new DataSource(d), modeId: 'mode_multi_abyss', round: 4, autoFinish: false,
    units: [{ uid: 1, chessId: 'chess_char_4_13_' + grade, skillIndex: 2, row: 10, col: 4, dir: 'RIGHT' }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  const renew = () => { b.retreat(u); assert.ok(b.redeploy(u)); };
  if (fresh) renew();
  const foe = (y, x) => {
    const e = h.spawn('enemy_1251_lysyta', { pos: [10 + y, 4 + x], mods: { speedMul: 0, hpMul: 500 } });
    e.atkCd = 999;
    return e;
  };
  const check = (high) => {
    assert.equal(u.kit.trait.dmgMul(b, u), high ? 1.18 : 1.13);
    assert.equal(u.s.dmgTakenMul, high ? 0.85 : 1);
    assert.equal(u.buffs.filter(x => x.key === 'mlynar:ranger').length, high ? 1 : 0);
    assert.equal(b.errorCount, 0);
  };
  return { ...h, u, renew, foe, check };
}

test('Ranger switches both effects together on checks 2/8/14, using the surrounding tiles', () => {
  for (const grade of ['a', 'b']) {
    const { u, foe, step, check } = field({ grade });
    foe(1, 0);
    foe(-1, 0);
    const e = foe(1.2, 1.2);
    step();
    check(false);
    step();
    check(true);
    e.y = 10;
    e.x = 5.51;
    step(5);
    check(true);
    step();
    check(false);
    assert.equal(u.mem.mlyNear, 2);
    e.x = 5.49;
    step(5);
    check(false);
    step();
    check(true);
  }
});

test('one wide body counts once, a released foe still counts, and skill interruption leaves Ranger attached', () => {
  const { b, u, foe, step, check, renew } = field();
  const e = foe(0, 3);
  e.hitArea = { w: 4.95, h: 2.95, dx: 0, dy: 0 };
  foe(1, 0);
  step(2);
  assert.equal(u.mem.mlyNear, 2);
  check(false);
  assert.ok(u.skill.activate('test', { free: true }));
  step(11);
  const close = foe(0, 0);
  assert.ok(b._checkBlock(close));
  b.releaseBlocked(u);
  u.skill.end('interrupt');
  assert.ok(close.alive && !close.blockedBy);
  step(6);
  check(true);
  const buff = u.findBuff('mlynar:ranger');
  assert.ok(u.skill.activate('test', { free: true }));
  step(11);
  u.skill.end('interrupt');
  step(12);
  assert.ok(u.findBuff('mlynar:ranger') === buff);
  check(true);
  renew();
  check(false);
  step();
  check(false);
  step();
  check(true);
});

test('preparation advances the holder, and moving changes its grid without resetting the timer', () => {
  const { b, u, foe, step, check } = field({ fresh: false });
  assert.equal(u._openingBlock.updates, 73);
  for (let i = 0; i < 3; i++) foe(0, 0);
  step();
  check(true);
  assert.ok(b.moveRedeploy(u, 10, 7));
  step(5);
  check(true);
  step();
  check(false);
});

test('other versions and rulesets retain the legacy radius', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_multi_normal' }]) {
    const { foe, step, check } = field(opts);
    foe(0, 0);
    foe(0, 1);
    const e = foe(1.2, 1.2);
    step(9);
    check(false);
    e.x = 4;
    step(8);
    check(true);
  }
});
