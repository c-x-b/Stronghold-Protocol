import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(resetData);
const hammer = 'enemy_1045_hammer_2';
const wall = chessRec({ id: 'wall', skill: null, stats: { blockCnt: 1, maxHp: 100000, atk: 0, def: 0 } });

function field({ version = 'act3autochess@V3_1_1', key = hammer, custom, ...opts } = {}) {
  const raw = getVersionData(version);
  const h = makeBattle({ data: { ...raw, chess: { wall } }, modeId: 'mode_multi_abyss', round: 10, autoFinish: false,
    content: 'generic', extraContent: [enemies], units: [{ uid: 1, row: 10, col: 5, chessId: 'wall' }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.atkCd = 999;
  const e = h.spawn(key, { pos: [10, 5], mods: { speedMul: 0 }, ...(custom ? { def: { ...raw.enemies[key] } } : {}) });
  const events = [];
  b.on('statusApplied', c => { if (c.target === u && c.status === 'stun') events.push(c.duration); });
  b.on('hit', c => { if (c.source === e && c.target === u && c.dmg.isAttack) events.push('hit'); });
  const reach = n => {
    assert.ok(h.runUntil(() => e.stats.attacks >= n, 30));
    assert.equal(b.errorCount, 0);
  };
  return { ...h, u, e, reach, events };
}

test('the third strike applies one seven-second stun before direct damage, keeping the released blocker', () => {
  const { b, reach, e, u, events } = field();
  reach(2);
  assert.deepEqual(events, ['hit', 'hit']);
  const hp = u.hp;
  b.on('statusApplied', c => { if (c.target === u) b.releaseBlocked(u); });
  reach(3);
  assert.deepEqual(events, ['hit', 'hit', 7, 'hit']);
  assert.equal(u.hp, hp - e.s.atk);
});

test('immunity still takes the hit, and a silenced third strike keeps its charge', () => {
  const h = field();
  h.u.def = { ...h.u.def, immune: new Set(['stun']) };
  h.reach(3);
  assert.deepEqual(h.events, ['hit', 'hit', 'hit']);
  const { b, reach, e, events } = field();
  reach(2);
  b.applyStatus(e, 'silence', { duration: 10 });
  reach(3);
  assert.deepEqual(events, ['hit', 'hit', 'hit']);
  b.removeBuff(e, 'silence');
  reach(4);
  assert.deepEqual(events.slice(3), [7, 'hit']);
});

test('a lethal third strike or a stun handler replacing the blocker cannot affect a new life', () => {
  for (const lethal of [true, false]) {
    const { b, u, reach, events } = field();
    reach(2);
    const seq = u._lifeSeq;
    if (lethal) {
      u.hp = 1;
      b.on('death', c => { if (c.unit === u) b.redeploy(u, { free: true }); });
    } else b.on('statusApplied', c => {
      if (c.target !== u) return;
      b.retreat(u);
      b.redeploy(u, { free: true });
    });
    reach(3);
    assert.notEqual(u._lifeSeq, seq);
    assert.ok(u.alive && !u.s.flags.stun);
    assert.equal(u.hp, u.s.maxHp);
    assert.deepEqual(events.slice(2), lethal ? [7, 'hit'] : [7]);
  }
});

test('a cut third windup spends no charge and a fresh blocker needs a fresh strike', () => {
  for (const replace of [false, true]) {
    const { b, u, e, reach, step, runUntil, events } = field();
    reach(2);
    assert.ok(runUntil(() => e.swing, 8));
    const wait = Math.ceil(e.atkCd * 30);
    if (replace) {
      b.retreat(u);
      assert.ok(b.redeploy(u, { free: true }));
    } else b.applyStatus(e, 'stun', { duration: 2 });
    step(wait);
    assert.deepEqual(events, ['hit', 'hit']);
    reach(3);
    assert.deepEqual(events.slice(2), [7, 'hit']);
  }
});

test('the lower grade, custom records, other modes and unverified dodge path retain their order', () => {
  for (const opts of [{ key: 'enemy_1045_hammer' }, { round: 14 }, { modeId: 'mode_single_18' },
    { version: 'act3autochess@V3_1' }, { custom: true }, { dodge: true }]) {
    const { reach, u, b, events } = field(opts);
    if (opts.dodge) b.addBuff(u, { key: 'avoid', mods: { dodgePhys: 1 } });
    reach(3);
    assert.equal(events[2], 'hit');
    assert.equal(typeof events[3], 'number');
  }
});

test('the dockworkers still charge three times and stun after their fourth hit', () => {
  for (const key of ['enemy_1160_hvyslr', 'enemy_1160_hvyslr_2']) {
    const { reach, events } = field({ key });
    reach(4);
    assert.deepEqual(events.slice(0, 4), ['hit', 'hit', 'hit', 'hit']);
    assert.equal(typeof events[4], 'number');
  }
});
