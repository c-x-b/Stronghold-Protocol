import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { effectiveProfile, performAttack } from '../../server/sim/ai.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', skillIndex = 2, version = 'act3autochess@V3_1_1', items = [], ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const h = makeBattle({
    data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 11, autoFinish: false, hooks: [],
    units: [{ uid: 1, row: 10, col: 3, chessId: 'chess_char_5_25_' + grade, skillIndex, items }], ...opts,
  });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  const spawn = (distance = 3.05) => h.spawn('enemy_1046_agent',
    { pos: [10, 3 + distance], mods: { hpMul: 1000, speedMul: 0, defMul: 0 } });
  const hits = [], attacks = [];
  b.on('damaged', ({ source, target, amount, dmg }) => { if (source === u) hits.push({ target, amount, dmg }); });
  b.on('attack', ({ attacker, isSkill }) => { if (attacker === u) attacks.push(isSkill); });
  const shoot = (...targets) => performAttack(b, u, effectiveProfile(u), targets);
  const fly = (n = 1) => { for (let i = 0; i < n; i++) b.projectiles.update(b.dt); };
  return { ...h, u, spawn, hits, attacks, shoot, fly, shots: b.projectiles,
    check() { assert.equal(b.errorCount, 0); h.invariants(); } };
}

test('Tocka ordinary and snow arrows travel at ten and trigger their own burst on arrival', () => {
  for (const grade of ['a', 'b']) for (const snow of [false, true]) {
    const { b, u, spawn, hits, shoot, shots, fly, check } = field({ grade });
    const e = spawn(), other = spawn(3.15);
    b._buildEnemyIndex();
    if (snow) b.addBuff(u, { key: 'tocka:snow' });
    shoot(e);
    assert.equal(shots.list[0].speed, 10);
    assert.ok(!u.findBuff('tocka:snow'));
    assert.ok(u.skill.activate('test', { free: true }));
    fly(8);
    assert.equal(hits.length, 0);
    fly();
    assert.deepEqual(hits.map(c => c.target.id), snow ? [e.id, other.id] : [e.id]);
    assert.ok(hits.every(c => !c.dmg.isSkill));
    check();
  }
});

test('a lost or replaced target and a new shooter life cannot inherit an armed burst', () => {
  for (const change of ['death', 'target', 'source']) {
    const { b, u, spawn, hits, shoot, fly, check } = field();
    const e = spawn();
    spawn(3.15);
    b._buildEnemyIndex();
    b.addBuff(u, { key: 'tocka:snow' });
    shoot(e);
    if (change === 'death') b.kill(e);
    if (change === 'target') e.deploySeq++;
    if (change === 'source') {
      b.retreat(u);
      assert.ok(b.redeploy(u, { free: true }));
    }
    fly(10);
    assert.equal(hits.length, change === 'source' ? 1 : 0);
    check();
  }
});

test('other skills, rounds and versions retain speed fourteen', () => {
  for (const opts of [{ skillIndex: 1 }, { round: 14 }, { version: 'act3autochess@V3_1' }]) {
    const { spawn, shoot, shots, check } = field(opts);
    shoot(spawn());
    assert.equal(shots.list[0].speed, 14);
    check();
  }
});
