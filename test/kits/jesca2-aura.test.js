import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

const aura = 'talent:jesca2:def';
function field({ version = 'act3autochess@V3_1_1', pair = false, ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const units = [
    { uid: 1, chessId: 'chess_char_4_14_a', skillIndex: 1, row: 10, col: 4, dir: 'RIGHT' },
    { uid: 2, kind: 'token', tokenId: 'token_10032_jesca2_jckshd', ownerUid: 1, row: 10, col: 5 },
    { uid: 3, chessId: 'chess_char_1_06_a', row: 10, col: 3 },
  ];
  if (pair) units.push(
    { uid: 4, chessId: 'chess_char_4_14_b', skillIndex: 1, row: 10, col: 2, dir: 'LEFT' },
    { uid: 5, kind: 'token', tokenId: 'token_10032_jesca2_jckshd', ownerUid: 4, row: 10, col: 1 },
  );
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, autoFinish: false, units, ...opts });
  h.b.start();
  return { ...h, u: h.unit(1), shield: h.unit(2), ally: h.unit(3) };
}

test('Jessica follows the new rear tile and drops both bonuses immediately on loss of HostMark', () => {
  const { b, u, shield, ally } = field();
  const covered = ally.s.def;
  assert.equal(ally.findBuff(aura).source, u);
  assert.equal(u.findBuff(aura).mods.defPct, u.def.talents[0].bb.def);
  assert.ok(!shield.findBuff(aura));
  assert.ok(b.moveRedeploy(shield, 11, 4));
  assert.equal(u.dir, 'UP');
  assert.ok(!ally.findBuff(aura));
  assert.ok(ally.s.def < covered);
  assert.ok(b.relocate(ally, 9, 4));
  assert.equal(ally.s.def, covered);
  assert.ok(b.relocate(shield, 11, 7));
  assert.ok(!u.findBuff(aura));
  assert.ok(!ally.findBuff(aura));
  assert.ok(b.relocate(shield, 11, 4));
  assert.equal(ally.s.def, covered);
  b.kill(shield);
  assert.equal(u.dir, 'RIGHT');
  assert.ok(!u.findBuff(aura));
  assert.ok(!ally.findBuff(aura));
  assert.equal(b.errorCount, 0);
});

test('two Jessicas keep one rear DEF bonus through shield break and remove it on recursive withdrawal', () => {
  const { b, unit, u, ally, shield } = field({ pair: true });
  const other = unit(4), otherShield = unit(5);
  const covered = ally.s.def;
  assert.equal(ally.buffs.filter(x => x.key === aura).length, 1);
  assert.equal(ally.findBuff(aura).source, u);
  b.kill(shield);
  assert.ok(!u.findBuff(aura));
  assert.equal(ally.findBuff(aura).source, other);
  assert.equal(ally.s.def, covered);
  b.kill(other);
  assert.equal(otherShield.alive, false);
  assert.ok(!ally.findBuff(aura));
  assert.ok(ally.s.def < covered);
  assert.equal(b.errorCount, 0);
});

test('a neighboring shield owned by another Jessica does not mark her', () => {
  const { b, unit, u, ally, shield } = field({ pair: true });
  b.retreat(shield);
  assert.ok(b.relocate(ally, 11, 3));
  assert.ok(b.moveRedeploy(unit(5), 10, 3));
  assert.ok(unit(4).findBuff(aura));
  assert.ok(!u.findBuff(aura));
  assert.equal(b.errorCount, 0);
});

test('other waves retain the timed shield aura after the shield breaks', () => {
  for (const opts of [{ round: 14 }, { version: 'act3autochess@V3_1' }]) {
    const { b, u, ally, shield, step } = field(opts);
    b.kill(shield);
    assert.ok(u.findBuff(aura));
    assert.ok(ally.findBuff(aura));
    step(10);
    assert.ok(!u.findBuff(aura));
    assert.ok(!ally.findBuff(aura));
    assert.equal(b.errorCount, 0);
  }
});
