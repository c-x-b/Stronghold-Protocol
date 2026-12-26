import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ version = 'act3autochess@V3_1_1', grade = 'a', pair = false, ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, autoFinish: false,
    units: (pair ? [1, 2] : [1]).map(uid => ({
      uid, row: 10, col: uid + 3, chessId: 'chess_char_5_14_' + grade, skillIndex: 2, dir: 'RIGHT',
    })), ...opts });
  const { b, unit } = h;
  b.start();
  const u = unit(1), events = [];
  b.on('statusApplied', c => { if (c.status === 'tremble') events.push(c.source.uid); });
  const enemy = (col = 7) => h.spawn('enemy_1251_lysyta', { pos: [10, col], mods: { speedMul: 0, hpMul: 100 } });
  const hit = (target, source = u) => b.dealDamage({ source, target, amount: 1, type: 'true' });
  return { ...h, u, enemy, hit, events };
}

test('tremble checks immunity before marking, and runs before shield and HP changes', () => {
  for (const grade of ['a', 'b']) {
    const { b, hit, enemy, events } = field({ grade });
    const t = enemy();
    t.def = { ...t.def, immune: new Set(['feared']) };
    hit(t);
    assert.deepEqual(events, []);
    t.def.immune.clear();
    b.addBuff(t, { key: 'shield', shieldHits: 1 });
    const states = [];
    b.on('damageApplying', () => states.push(!!t.s.flags.tremble));
    assert.equal(hit(t), 0);
    b.removeBuff(t, 'tremble');
    hit(t);
    assert.deepEqual(states, [true, false]);
    assert.deepEqual(events, [1]);
    assert.equal(b.errorCount, 0);
  }
});

test('each Siege holds her own mark through a move but not a real redeployment', () => {
  const { b, u, unit, hit, enemy, events } = field({ pair: true });
  const t = enemy();
  hit(t);
  hit(t, unit(2));
  assert.ok(b.moveRedeploy(u, 11, 4));
  hit(t);
  assert.deepEqual(events, [1, 2]);
  b.retreat(u);
  assert.ok(t.s.flags.tremble);
  assert.ok(b.redeploy(u));
  hit(t);
  hit(t, unit(2));
  assert.deepEqual(events, [1, 2, 1]);
  assert.equal(b.errorCount, 0);
});

test('a blocked swing is interrupted immediately, even if released later that tick', () => {
  for (const order of ['blocked', 'unblock', 'distant']) {
    const { b, hit, enemy, u } = field();
    const t = enemy(order === 'distant' ? 7 : 4);
    if (order !== 'distant') assert.ok(b._checkBlock(t));
    t.swing = true;
    t.swingTargets = [u];
    if (order === 'unblock') b.releaseBlocked(u);
    hit(t);
    b.releaseBlocked(u);
    assert.ok(t.s.flags.tremble && !t.blockedBy);
    assert.equal(t.swing, order !== 'blocked');
    if (order === 'blocked') assert.equal(t.swingTargets, null);
  }
});

test('outside regulation immunity still consumes the old first-hit marker', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const { hit, enemy, events } = field(opts);
    const t = enemy();
    t.def = { ...t.def, immune: new Set(['feared']) };
    hit(t);
    t.def.immune.clear();
    hit(t);
    assert.deepEqual(events, []);
  }
});

test('Sigh protects Siege herself but only counts other occupants, including lions and shields', () => {
  for (const grade of ['a', 'b']) {
    const { b, u } = field({ grade });
    const { damage_resistance: dr, atk } = u.def.talents[0].bb;
    const base = u.s.atk;
    assert.equal(u.s.physTakenMul, 1 - dr);
    assert.ok(!u.findBuff('siege2:kings'));
    const lion = b.spawnToken(u, 'token_10040_siege2_vlion', 11, 4, {});
    assert.equal(lion.s.physTakenMul, 1 - dr);
    assert.equal(u.s.atk, base * (1 + atk));
    const shield = b.spawnToken(u, 'token_10032_jesca2_jckshd', 11, 5, {});
    assert.equal(shield.s.physTakenMul, 1 - dr);
    assert.equal(u.s.atk, base * (1 + 2 * atk));
    assert.ok(b.relocate(shield, 11, 7));
    assert.equal(shield.s.physTakenMul, 1);
    assert.equal(u.s.atk, base * (1 + atk));
    b.retreat(lion);
    assert.equal(u.s.atk, base);
    assert.ok(!u.findBuff('siege2:kings'));
    assert.ok(b.moveRedeploy(u, 10, 7));
    assert.equal(shield.s.physTakenMul, 1 - dr);
    assert.equal(u.s.atk, base * (1 + atk));
    assert.ok(b.relocate(shield, 11, 4));
    assert.equal(u.s.atk, base);
    assert.equal(b.errorCount, 0);
  }
});

test('Sigh switches coverage in the same step on move and loss of a source', () => {
  const { b, unit, u } = field({ pair: true });
  const second = unit(2);
  const ally = b.spawnToken(second, 'token_10040_siege2_vlion', 11, 4, {});
  const factor = 1 - u.def.talents[0].bb.damage_resistance;
  assert.equal(ally.s.physTakenMul, factor);
  assert.ok(b.relocate(second, 11, 7));
  assert.equal(ally.findBuff('siege2:sigh').source, u);
  assert.ok(b.relocate(second, 10, 5));
  b.kill(u);
  assert.equal(ally.findBuff('siege2:sigh').source, second);
  assert.equal(ally.s.physTakenMul, factor);
  assert.ok(b.relocate(second, 11, 7));
  assert.equal(ally.s.physTakenMul, 1);
  assert.ok(!second.findBuff('siege2:kings'));
  assert.equal(b.errorCount, 0);
});

test('other waves keep the Sigh pulse', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }]) {
    const { b, u } = field(opts);
    const lion = b.spawnToken(u, 'token_10040_siege2_vlion', 11, 4, {});
    assert.equal(lion.s.physTakenMul, 1);
    assert.ok(!u.findBuff('siege2:kings'));
    assert.equal(b.errorCount, 0);
  }
});
