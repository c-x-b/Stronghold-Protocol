import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });
const key = 'bond:raidShip';
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' vs ' + b);

function field({ version = 'act3autochess@V3_1_1', chessId = 'chess_char_3_18_a', skillIndex = 1, layers = 85, ...opts } = {}) {
  const d = getVersionData(version);
  setGameData(d);
  const h = makeBattle({ data: new DataSource(d), modeId: 'mode_multi_abyss', round: 4, autoFinish: false,
    units: [{ uid: 1, chessId, skillIndex, row: 10, col: 4, dir: 'RIGHT' }],
    bonds: { raidShip: { active: true, count: 2, tier: 1, layers } }, ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  const cast = () => assert.ok(u.skill.activate('test', { free: true }));
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, u, cast, check };
}

test('Raid reads zero and nonzero layers on the holder pulse, maintains HP ratio and leaves team ASPD alone', () => {
  for (const layers of [0, 85]) {
    const { b, u, step, cast, check } = field({ layers });
    assert.equal(u._openingBlock.updates, 73);
    // Isolate the bond from Ethan S2's own ATK bonus.
    u.base.atk = 100;
    u.base.maxHp = 1000;
    u.markDirty();
    u.skill.spec = { ...u.skill.spec, mods: {} };
    u.hp = u.s.maxHp / 2;
    cast();
    step(7);
    assert.equal(u.s.atk, 100);
    assert.equal(u.s.maxHp, 1000);
    assert.equal(u.s.aspd, layers ? 150 : 100);
    step();
    const atk = layers ? 210 : 125;
    close(u.s.atk, atk);
    close(u.s.maxHp, atk * 10);
    close(u.hp, atk * 5);
    assert.equal(b.addLayers(u.ownerId, 'raidShip', 4), 4);
    step(8);
    close(u.s.atk, atk);
    step();
    close(u.s.atk, atk + 4);
    close(u.s.maxHp, (atk + 4) * 10);
    close(u.hp, (atk + 4) * 5);
    u.skill.end('interrupt');
    assert.equal(u.s.atk, 100);
    close(u.hp, 500);
    assert.equal(u.s.aspd, layers ? 150 : 100);
    cast();
    step(8);
    assert.equal(u.s.atk, 100);
    step();
    close(u.s.atk, atk + 4);
    check();
  }
});

test('Hoederer S3 waits for the lead and a pulse, then adds to the skill multiplier', () => {
  const { b, u, step, cast, check } = field({ chessId: 'chess_char_4_21_a', skillIndex: 2, layers: 81 });
  assert.equal(b.getPlayer(u.ownerId).bonds.raidShip.layers, 85);
  const atk = u.s.atk;
  cast();
  step(44);
  assert.ok(u.skill.cast?.windup && !u.skill.active && !u.findBuff(key));
  step(2);
  assert.ok(u.skill.active);
  close(u.s.atk, atk * 1.6);
  step(6);
  assert.ok(!u.findBuff(key));
  step();
  close(u.s.atk, atk * 2.7);
  u.skill.end('manual');
  close(u.s.atk, atk);
  check();
});

test('control alone does not end Blemishine S2, an actual interruption clears Raid at once', () => {
  const { b, u, step, cast, check } = field({ chessId: 'chess_char_3_12_b', layers: 79 });
  assert.equal(b.getPlayer(u.ownerId).bonds.raidShip.layers, 85);
  const atk = u.s.atk;
  cast();
  b.applyStatus(u, 'stun', { duration: 1 });
  step(8);
  assert.ok(u.s.flags.stun && u.skill.active);
  close(u.s.atk, atk * 2.8);
  u.skill.end('interrupt');
  close(u.s.atk, atk);
  step(9);
  assert.ok(!u.findBuff(key));
  check();
});

test('deploy skills read during preparation and on a fresh life, permanent EmptyAbility does not', () => {
  for (const chessId of ['chess_char_3_11_a', 'chess_char_6_05_b']) {
    const { b, u, step, check } = field({ chessId });
    assert.ok(u.skill.active);
    close(u.findBuff(key).mods.hpPct, 1.1);
    b.retreat(u);
    assert.ok(!u.findBuff(key));
    assert.ok(b.redeploy(u, { free: true }));
    assert.ok(!u.findBuff(key));
    step();
    close(u.findBuff(key).mods.hpPct, 1.1);
    check();
  }
  const { u, step, check } = field({ skillIndex: 0 });
  step(20);
  assert.ok(u.skill.active && !u.findBuff(key));
  check();
});

test('landing with a full charge is not a skill activation; the previous behaviour stays on other fields', () => {
  for (const opts of [{}, { round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const { u, step, spawn, check } = field({ ...opts, chessId: 'chess_char_3_12_b' });
    const seq = u.deploySeq;
    u.skill.setSpTotal(u.skill.spCost);
    u.skill.opReadyAt = Infinity;
    spawn('enemy_1046_agent', { pos: [11, 8], mods: { speedMul: 0, hpMul: 100 } });
    for (let i = 0; i < 60 && u.deploySeq === seq; i++) step();
    assert.ok(u.deploySeq > seq && u.skill.ready && !u.skill.active);
    assert.equal(!!u.findBuff(key), Object.keys(opts).length !== 0);
    check();
  }
});

test('only the verified duration skills use this window, including the same skill on a golden card', () => {
  for (const [piece, indexes] of [
    ['1_12', [1]], ['2_21', [1]], ['3_11', [0, 1, 2]], ['3_12', [1, 2]], ['3_18', [1]],
    ['4_03', [1, 2]], ['4_21', [2]], ['5_13', [1, 2]], ['6_05', [1, 2]], ['6_13', [1]],
  ]) for (const tier of ['a', 'b']) for (const skillIndex of indexes) {
    const { u, step, cast, check } = field({ chessId: 'chess_char_' + piece + '_' + tier, skillIndex });
    if (!u.skill.active) cast();
    step(55);
    assert.equal(!!u.findBuff(key), u.skill.id !== 'skchr_demetr_3', u.skill.id);
    check();
  }
});

test('retreat in the lead drops the prior lifetime and its scheduled checks', () => {
  const { b, u, step, cast, check } = field({ chessId: 'chess_char_4_21_a', skillIndex: 2 });
  cast();
  step(44);
  assert.ok(u.skill.cast?.windup);
  b.retreat(u);
  assert.ok(b.redeploy(u, { free: true }));
  step(12);
  assert.ok(!u.skill.active && !u.findBuff(key));
  check();
});

test('a replacement identity or an initially unselectable holder does not acquire the regular skill bonus', () => {
  for (const reason of ['standInFor', 'diyFor', 'untargetable']) {
    const { u, step, cast, check } = field({ setup(b) {
      b.on('deploy', ({ unit }) => {
        if (reason === 'untargetable') b.addBuff(unit, { key: 'hide', flags: { untargetable: true }, duration: 0.1 });
        else unit.def = { ...unit.def, [reason]: 'other' };
      }, { priority: 200 });
    } });
    cast();
    step(12);
    assert.ok(u.skill.active && !u.s.flags.untargetable && !u.findBuff(key));
    check();
  }
});
