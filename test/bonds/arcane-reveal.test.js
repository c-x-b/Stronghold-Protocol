import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { enemyStealthed } from '../../server/sim/targeting.js';
import { readers } from '../helpers/bondReaders.js';

after(() => { setGameData(null); resetData(); });
const reveal = e => e.findBuff('bond:arcane:reveal');

function field(opts) {
  const players = [0, 1].map(seat => ({
    playerId: 'p' + (seat + 1), seat, side: 'L', colOffset: 0,
    units: (seat ? [7, 9] : [3]).map((col, i) => ({
      uid: seat + 1 + i, chessId: 'member', row: 10, col, dir: i ? 'LEFT' : 'RIGHT',
    })),
    bonds: { arcaneShip: { active: true, count: seat + 2, tier: seat + 1, layers: 0 } },
  }));
  const h = readers('arcaneShip', { players, ...opts });
  const enemy = x => h.spawn('enemy_1046_agent', { pos: [10, x], mods: { speedMul: 0, hpMul: 100 } });
  return { ...h, enemy };
}

test('Arcane checks the source seat, covers before stealth and preserves the underlying status across exits', () => {
  const { b, enemy, step } = field();
  const e = enemy(4);
  assert.ok(!reveal(e));
  e.x = 8;
  step();
  const first = reveal(e);
  assert.ok(first);
  b.applyStatus(e, 'stealth', { duration: 20, force: true });
  assert.ok(e.s.flags.stealth && !enemyStealthed(e));
  assert.equal(reveal(e), first);
  e.x = 4;
  step();
  assert.ok(!reveal(e) && enemyStealthed(e));
  e.x = 8;
  step();
  assert.ok(reveal(e) && reveal(e) !== first);
  assert.equal(b.errorCount, 0);
});

test('two overlapping Arcane sources keep a single reveal through interruption, movement and replacement', () => {
  const { b, enemy, unit } = field();
  const a = unit(2), v = unit(3), e = enemy(8);
  const held = reveal(e);
  assert.ok(held);
  b.emit('skillEnd', { unit: a, reason: 'interrupt' });
  b.kill(a);
  assert.equal(reveal(e), held);
  assert.ok(b.moveRedeploy(v, 11, 5));
  assert.ok(!reveal(e));
  assert.ok(b.redeploy(a, { free: true }));
  assert.ok(reveal(e));
  b.retreat(a);
  assert.ok(!reveal(e));
  b.kill(e);
  assert.equal(b.errorCount, 0);
});

test('unblocking does not detach reveal or remove other flags, including on an airborne enemy', () => {
  const { b, enemy, unit, step } = field();
  const e = enemy(7);
  assert.ok(b._checkBlock(e));
  b.releaseBlocked(unit(2));
  assert.ok(!e.blockedBy && reveal(e));
  e.motion = 'FLY';
  b.addBuff(e, { key: 'test', flags: { untargetable: true, invulnerable: true, stealth: true } });
  step();
  assert.ok(e.isFlying && e.s.flags.untargetable && e.s.flags.invulnerable && !enemyStealthed(e));
  b.kill(e);
  assert.ok(!reveal(e));
});

test('other boards retain stealth-only coverage', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const { b, enemy, step } = field(opts);
    const e = enemy(8);
    step(7);
    assert.ok(!reveal(e));
    b.applyStatus(e, 'stealth', { duration: 20, force: true });
    assert.ok(reveal(e));
  }
});
