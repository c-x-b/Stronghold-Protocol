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

test('stun immunity still takes the hit', () => {
  const h = field();
  h.u.def = { ...h.u.def, immune: new Set(['stun']) };
  h.reach(3);
  assert.deepEqual(h.events, ['hit', 'hit', 'hit']);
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

for (const [key, charged] of [[hammer, 3], ['enemy_1045_hammer', 3], ['enemy_1160_hvyslr', 4], ['enemy_1160_hvyslr_2', 4]]) {
  test(key + ' applies one seven-second stun before damage, keeping the released blocker', () => {
    const { b, reach, e, u, events } = field({ key });
    reach(charged - 1);
    assert.deepEqual(events, Array(charged - 1).fill('hit'));
    const hp = u.hp;
    b.on('statusApplied', c => { if (c.target === u) b.releaseBlocked(u); });
    reach(charged);
    assert.deepEqual(events.slice(charged - 1), [7, 'hit']);
    assert.equal(u.hp, hp - e.s.atk);
  });

  test(key + ' keeps its charged stun after silence and applies it once before a hit', () => {
    const { b, e, reach, events } = field({ key });
    reach(charged - 1);
    assert.deepEqual(events, Array(charged - 1).fill('hit'));
    b.applyStatus(e, 'silence', { duration: 10 });
    reach(charged);
    assert.deepEqual(events, Array(charged).fill('hit'));
    b.removeBuff(e, 'silence');
    reach(charged + 1);
    assert.deepEqual(events.slice(charged), [7, 'hit']);
  });

  test(key + ' keeps its charge through a stun or a blocker replacement during windup', () => {
    for (const replace of [false, true]) {
      const { b, u, e, reach, step, runUntil, events } = field({ key });
      reach(charged - 1);
      assert.ok(runUntil(() => e.swing, 8));
      const wait = e.swing.at - b.tickCount + 1;
      if (replace) {
        b.retreat(u);
        assert.ok(b.redeploy(u, { free: true }));
      } else b.applyStatus(e, 'stun', { duration: 2 });
      step(wait);
      assert.deepEqual(events, Array(charged - 1).fill('hit'));
      reach(charged);
      assert.deepEqual(events.slice(charged - 1), [7, 'hit']);
    }
  });

  test(key + ' preserves the prior order for custom records, other modes and unverified dodge', () => {
    for (const opts of [{ round: 14 }, { modeId: 'mode_single_18' },
      { version: 'act3autochess@V3_1' }, { custom: true }, { dodge: true }]) {
      const { reach, u, b, events } = field({ key, ...opts });
      if (opts.dodge) b.addBuff(u, { key: 'avoid', mods: { dodgePhys: 1 } });
      reach(charged);
      assert.equal(events[charged - 1], 'hit');
      assert.equal(typeof events[charged], 'number');
    }
  });
}
