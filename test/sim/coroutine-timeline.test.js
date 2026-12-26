import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { Battle } from '../../server/sim/Battle.js';
import { DataSource, getDefaultSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { chessRec, makeBattle, checkInvariants } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function makeSyntheticField(rows, { split = false, dpInit = 50, round = 6, modeId = 'mode_multi_abyss', version = 'act3autochess@V3_1_1' } = {}) {
  const chess = {}, kits = {};
  const units = rows.map((r, i) => {
    const id = `ct_${i}`;
    chess[id] = chessRec({
      id,
      stats: {
        maxHp: 2000, atk: 100, def: 0, res: 0, blockCnt: 1,
        cost: r.cost ?? 6, respawnTime: r.respawnTime ?? 0,
      },
      skill: r.skill ?? { skillType: 'MANUAL', spCost: 10, initSp: r.initSp ?? 10, spType: r.spType ?? 'INCREASE_WITH_TIME' },
    });
    kits[id] = () => ({ skill: { kind: 'instant', trigger: 'SP_FULL', ...(r.kit ?? {}) } });
    return { chessId: id, kind: 'chess', uid: i + 1, row: r.row ?? 10, col: r.col ?? (3 + i) };
  });
  const players = split ? units.map((u, seat) => ({
    playerId: `p${seat}`, seat, side: 'L', colOffset: 0, units: [u], bonds: {}, playerEffects: [],
  })) : undefined;
  const data = new DataSource({ config: { version: { id: version } }, chess }, getDefaultSource());
  const h = makeBattle({
    modeId, round, data, units, kits, players,
    autoFinish: false, timeLimit: 200,
    flags: { startOpCooldown: undefined, dpInit, dpPerSec: 0, dpMax: 99 },
  });
  h.b.start();
  return { ...h, op: (i) => h.unit(`ct_${i}`) };
}

function makeRealField({ units, round = 6, stageId = 'act3autochess_m02', waveId, spawns, ...opts }) {
  const raw = getVersionData('act3autochess@V3_1_1');
  setGameData(raw);
  const h = makeBattle({
    data: new DataSource(raw),
    modeId: 'mode_multi_abyss',
    round,
    stageId,
    ...(waveId ? { waveId } : {}),
    ...(spawns ? { spawns } : {}),
    units,
    autoFinish: false,
    hooks: [],
    ...opts,
  });
  h.b.start();
  return h;
}

test('auto-redeploy precedes manual skill check per player without granting an extra object update on redeploy tick', () => {
  // Operator with initSp === spCost auto-redeploys on t21 and immediately casts on t21 (same player trigger),
  // without receiving an extra object-pass natural SP tick on t21.
  {
    const h = makeSyntheticField([{ col: 3, respawnTime: 0, initSp: 10, spType: 'INCREASE_WITH_TIME' }]);
    const u = h.op(0);
    const order = [];
    let timeSpOn21 = 0;
    h.b.on('deploy', ({ unit, initial }) => { if (!initial && unit === u) order.push(['deploy', h.b.tickCount]); });
    h.b.on('skillStart', ({ unit }) => { if (unit === u) order.push(['skill', h.b.tickCount]); });
    h.b.on('spGain', ({ unit, reason }) => { if (unit === u && reason === 'time' && h.b.tickCount === 21) timeSpOn21++; });
    h.b.kill(u);
    h.step(22); // ticks 0..21
    assert.deepEqual(order, [['deploy', 21], ['skill', 21]]);
    assert.equal(timeSpOn21, 0);
    checkInvariants(h.b);
  }

  // Operator 1 SP short (initSp 9 / spCost 10) does NOT get a phantom natural SP tick on its t21 redeploy tick.
  {
    const h = makeSyntheticField([{ col: 3, respawnTime: 0, initSp: 9, spType: 'INCREASE_WITH_TIME' }]);
    const u = h.op(0);
    const casts = [];
    h.b.on('skillStart', ({ unit }) => { if (unit === u) casts.push(h.b.tickCount); });
    h.b.kill(u);
    h.step(22); // ticks 0..21
    assert.equal(u.alive, true);
    assert.equal(u.skill.spTotal, 9);
    assert.deepEqual(casts, []);
    checkInvariants(h.b);
  }

  // Auto-redeploy and manual-skill budgets are independent; manual check still scans from chess order start:
  // A (col 3) is alive and full SP, B (col 5) auto-redeploys on t21 with full SP -> B deploys, A casts on t21, B casts on t27.
  {
    const h = makeSyntheticField([
      { col: 3, respawnTime: 0, initSp: 10 },
      { col: 5, respawnTime: 0, initSp: 10 },
    ]);
    const B = h.op(1);
    const events = [];
    h.b.on('deploy', ({ unit, initial }) => { if (!initial) events.push(['deploy', h.b.tickCount, unit.uid]); });
    h.b.on('skillStart', ({ unit }) => events.push(['skill', h.b.tickCount, unit.uid]));
    h.b.kill(B);
    h.step(28); // ticks 0..27
    assert.deepEqual(events, [
      ['deploy', 21, 2],
      ['skill', 21, 1],
      ['skill', 27, 2],
    ]);
    checkInvariants(h.b);
  }

  // Per-player trigger runs Player 0 (auto-deploy -> manual skill) completely BEFORE Player 1 (auto-deploy -> manual skill).
  {
    const h = makeSyntheticField([
      { col: 3, respawnTime: 0, initSp: 10 },
      { col: 5, respawnTime: 0, initSp: 10 },
    ], { split: true });
    const events = [];
    h.b.on('deploy', ({ unit, initial }) => { if (!initial) events.push(['deploy', h.b.tickCount, unit.uid]); });
    h.b.on('skillStart', ({ unit }) => events.push(['skill', h.b.tickCount, unit.uid]));
    h.b.kill(h.op(0));
    h.b.kill(h.op(1));
    h.step(22);
    assert.deepEqual(events, [
      ['deploy', 21, 1],
      ['skill', 21, 1],
      ['deploy', 21, 2],
      ['skill', 21, 2],
    ]);
    checkInvariants(h.b);
  }
});

test('existing in-flight projectile kills and defensive-SP hits settle before same-tick manual skill checks', () => {
  // Case 1: Old bolt kills Pith's sole target on t21 -> Pith has no target, so Estelle (col 8) casts on t21.
  // Adjacent start ticks produce target death at t20 (Estelle t21), t21 (Estelle t21), and t22 (Pith t21, Estelle t27).
  for (const [startTick, expectedFirst] of [[2, [21, 2]], [3, [21, 2]], [4, [21, 1]]]) {
    const h = makeRealField({
      round: 5,
      units: [
        { uid: 1, chessId: 'chess_char_3_22_a', row: 10, col: 4, dir: 'RIGHT' },
        { uid: 2, chessId: 'chess_char_1_02_a', row: 10, col: 8, dir: 'RIGHT' },
      ],
    });
    const pith = h.unit(1), estelle = h.unit(2);
    const starts = [];
    h.b.on('skillStart', ({ unit }) => starts.push([h.b.tickCount, unit.uid]));
    // Hold the first selector until the intended registration boundary.
    pith.atkCd = startTick * h.b.dt;
    h.step(startTick);
    // Spawn a 1-HP enemy 1.9 tiles right of Pith so her bolt (released startTick + 12, speed 10, 6 ticks travel)
    // lands on startTick + 18 (t20, t21, t22).
    h.spawn('enemy_1422_lrsldr', { pos: [10, 5.9], mods: { speedMul: 0, hpMul: 0.001, atkMul: 0 } });
    h.step();
    assert.equal(pith.swing.at, startTick + (pith.s.aspd === 160 ? 11 : 12));
    h.step(20 - startTick - 1); // now at t20
    pith.skill.gainSp(pith.skill.spCost, 'test');
    estelle.skill.gainSp(estelle.skill.spCost, 'test');
    // Give Estelle her own live melee target at t20
    h.spawn('enemy_1422_lrsldr', { pos: [10, 8], mods: { speedMul: 0, hpMul: 100, atkMul: 0 } });
    h.step(8); // ticks 20..27
    assert.deepEqual(starts[0], expectedFirst, `startTick=${startTick}`);
    checkInvariants(h.b);
  }

  // Case 2: Existing enemy crossbow bolt hits Estelle S2 (INCREASE_WHEN_DAMAGED) on t27, filling SP 23 -> 24,
  // allowing Estelle S2 to activate on t27 (adjacent t26 -> t27, t28 -> t33).
  for (const [spawnTick, expectedCast] of [[2, 27], [3, 27], [4, 33]]) {
    const h = makeRealField({
      round: 6,
      units: [{ uid: 1, chessId: 'chess_char_1_02_a', row: 10, col: 4, skillIndex: 1, dir: 'RIGHT' }],
    });
    const estelle = h.unit(1);
    assert.equal(estelle.skill.spType, 'hurt');
    const starts = [];
    h.b.on('skillStart', ({ unit }) => { if (unit === estelle) starts.push(h.b.tickCount); });
    h.step(spawnTick);
    h.spawn('enemy_1019_jshoot', { pos: [10, 6], mods: { speedMul: 0, hpMul: 100 } });
    h.step(23 - spawnTick);
    estelle.skill.setSpTotal(estelle.skill.spCost - 1);
    // Give Estelle an in-range melee enemy for DEFAULT trigger
    h.spawn('enemy_1422_lrsldr', { pos: [10, 4], mods: { speedMul: 0, hpMul: 100, atkMul: 0 } });
    h.step(12); // ticks 23..34
    assert.equal(starts[0], expectedCast, `spawnTick=${spawnTick}`);
    checkInvariants(h.b);
  }
});

test('ally object updates precede manual skill checks and coroutine registration order separates early vs late attack SP', () => {
  // Object pass precedes manual check: target appears before t27 allies -> Pith starts normal swing in allies,
  // so at t27 skillStart her normal swing is already present.
  {
    const h = makeRealField({
      round: 5,
      units: [{ uid: 1, chessId: 'chess_char_3_22_a', row: 10, col: 4, dir: 'RIGHT' }],
    });
    const pith = h.unit(1);
    pith.skill.gainSp(pith.skill.spCost, 'test');
    let swingAtSkillStart = null;
    h.b.on('skillStart', ({ unit }) => { if (unit === pith) swingAtSkillStart = !!unit.swing; });
    h.step(27);
    h.spawn('enemy_1422_lrsldr', { pos: [10, 6], mods: { speedMul: 0, hpMul: 100, atkMul: 0 } });
    h.step(); // tick 27
    assert.equal(swingAtSkillStart, true);
    checkInvariants(h.b);
  }

  // Early-registered normal attacks (t9 -> t21, t15 -> t27) release and grant attack SP BEFORE t21/t27 manual check;
  // adjacent t10 -> t22 and t16 -> t28 wait for t27 and t33.
  for (const [startTick, expectedCast] of [[8, 21], [9, 21], [10, 27], [14, 27], [15, 27], [16, 33]]) {
    const h = makeRealField({
      round: 5,
      units: [{ uid: 1, chessId: 'chess_char_3_22_a', row: 10, col: 4, dir: 'RIGHT' }],
    });
    const pith = h.unit(1);
    pith.skill.setSpTotal(pith.skill.spCost - 1);
    const starts = [];
    h.b.on('skillStart', ({ unit }) => { if (unit === pith) starts.push(h.b.tickCount); });
    // Hold the first selector until the intended registration boundary.
    pith.atkCd = startTick * h.b.dt;
    h.step(startTick);
    h.spawn('enemy_1422_lrsldr', { pos: [10, 6], mods: { speedMul: 0, hpMul: 100, atkMul: 0 } });
    h.step();
    assert.equal(pith.swing.at, startTick + (pith.s.aspd === 160 ? 11 : 12));
    h.step(35 - startTick - 1);
    assert.equal(starts[0], expectedCast, `100 ASPD startTick=${startTick}`);
    checkInvariants(h.b);
  }

  // Late-registered normal attacks (160 ASPD: t16 -> t27; 100 ASPD: t21 -> t33) release AFTER manual check -> wait 6 ticks.
  for (const [aspdAdd, startTick, expectedCast] of [[60, 15, 27], [60, 16, 33], [60, 17, 33], [0, 20, 33], [0, 21, 39], [0, 22, 39]]) {
    const h = makeRealField({
      round: 5,
      units: [{ uid: 1, chessId: 'chess_char_3_22_a', row: 10, col: 4, dir: 'RIGHT' }],
    });
    const pith = h.unit(1);
    if (aspdAdd > 0) h.b.addBuff(pith, { key: 'test:aspd', mods: { aspd: aspdAdd }, persist: true });
    assert.equal(pith.s.aspd, 100 + aspdAdd);
    pith.skill.setSpTotal(pith.skill.spCost - 1);
    const starts = [];
    h.b.on('skillStart', ({ unit }) => { if (unit === pith) starts.push(h.b.tickCount); });
    // Hold the first selector until the intended registration boundary.
    pith.atkCd = startTick * h.b.dt;
    h.step(startTick);
    h.spawn('enemy_1422_lrsldr', { pos: [10, 6], mods: { speedMul: 0, hpMul: 100, atkMul: 0 } });
    h.step();
    assert.equal(pith.swing.at, startTick + (pith.s.aspd === 160 ? 11 : 12));
    h.step(41 - startTick - 1);
    assert.equal(starts[0], expectedCast, `aspdAdd=${aspdAdd} startTick=${startTick}`);
    checkInvariants(h.b);
  }
});

test('regular wave spawn registered at t14 becomes visible to same-tick manual skill checks at t105', () => {
  const raw = getVersionData('act3autochess@V3_1_1');
  setGameData(raw);
  const wave = raw.waves.act3autochess_02;
  const spawns = wave.spawns.map((s, actionIndex) => ({ ...s, enemyKey: s.key, actionIndex }));

  // R2 act3autochess_m03 spawns enemy_1005_yokai at (9,10) on t105.
  // Pith facing RIGHT at (9,8) or (9,9) covers (9,10) and activates on t105; at (9,6) she cannot reach (9,10).
  for (const [col, expectedCast] of [[8, 105], [9, 105], [6, undefined]]) {
    const ds = new DataSource(raw);
    const stage = ds.getStage('act3autochess_m03');
    const b = new Battle({
      data: ds,
      modeId: 'mode_multi_abyss',
      round: 2,
      stage,
      waveId: 'act3autochess_02',
      spawns,
      players: [{
        playerId: 'p1', seat: 1, side: 'L', colOffset: 0,
        units: [{ uid: 1, kind: 'chess', chessId: 'chess_char_3_22_a', row: 9, col, dir: 'RIGHT' }],
        bonds: {}, playerEffects: [],
      }],
      autoFinish: false,
      quiet: true,
    });
    b.start();
    assert.equal(b._waveAfterObjects, true);
    const pith = b.allyUnits.find((u) => u.uid === 1);
    pith.skill.gainSp(pith.skill.spCost, 'test');
    const starts = [];
    let yokaiSpawnTick = null;
    b.on('enemySpawn', ({ enemy }) => { if (enemy.def?.key === 'enemy_1005_yokai' && yokaiSpawnTick == null) yokaiSpawnTick = b.tickCount; });
    b.on('skillStart', ({ unit }) => { if (unit === pith) starts.push(b.tickCount); });
    for (let i = 0; i < 106; i++) b.step(); // ticks 0..105
    assert.equal(yokaiSpawnTick, 105);
    assert.equal(starts[0], expectedCast, `col=${col}`);
    checkInvariants(b);
  }
});

test('existing projectile killing target or stunning attacker cancels a pending swing due on the same tick', () => {
  // Existing projectile kills attacker's target on swing.at -> coroutine swing fizzles (no attack, no attack SP)
  {
    const h = makeRealField({
      round: 5,
      units: [{ uid: 1, chessId: 'chess_char_3_22_a', row: 10, col: 4, dir: 'RIGHT' }],
    });
    const pith = h.unit(1);
    const beforeSp = pith.skill.spTotal;
    const enemy = h.spawn('enemy_1422_lrsldr', { pos: [10, 6], mods: { speedMul: 0, hpMul: 100, atkMul: 0 } });
    h.step(); // tick 0: Pith starts swing (at = 12)
    assert.ok(pith.swing);
    const due = pith.swing.at;
    h.step(due - h.b.tickCount - 1); // create a projectile one frame before `due`
    // Add an existing projectile that lands during `due` projectiles pass (before coroutine resume) and kills `enemy`
    h.b.projectiles.add({ from: { x: enemy.x, y: enemy.y }, to: { x: enemy.x, y: enemy.y }, speed: 30, onHit: () => h.b.kill(enemy) });
    const attacks = [];
    h.b.on('attack', ({ attacker }) => { if (attacker === pith) attacks.push(h.b.tickCount); });
    h.step(2); // tick `due`
    assert.deepEqual(attacks, []);
    assert.equal(pith.skill.spTotal, beforeSp);
    checkInvariants(h.b);
  }

  // Existing projectile stuns attacker on swing.at -> coroutine swing is cancelled before firing
  {
    const h = makeRealField({
      round: 5,
      units: [{ uid: 1, chessId: 'chess_char_3_22_a', row: 10, col: 4, dir: 'RIGHT' }],
    });
    const pith = h.unit(1);
    h.spawn('enemy_1422_lrsldr', { pos: [10, 6], mods: { speedMul: 0, hpMul: 100, atkMul: 0 } });
    h.step();
    const due = pith.swing.at;
    h.step(due - h.b.tickCount - 1);
    h.b.projectiles.add({
      from: { x: pith.x, y: pith.y }, to: { x: pith.x, y: pith.y }, speed: 30,
      onHit: () => h.b.applyStatus(pith, 'stun', { duration: 1 }),
    });
    const attacks = [];
    h.b.on('attack', ({ attacker }) => { if (attacker === pith) attacks.push(h.b.tickCount); });
    h.step(2);
    assert.deepEqual(attacks, []);
    assert.equal(pith.swing, null);
    checkInvariants(h.b);
  }
});
