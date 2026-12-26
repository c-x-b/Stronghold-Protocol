import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 9, autoFinish: false, hooks: [],
    units: [{ uid: 1, chessId: 'chess_char_5_08_' + grade, skillIndex: 1, row: 10, col: 4, dir: 'RIGHT' },
      { uid: 2, chessId: 'chess_char_1_06_a', row: 11, col: 4, dir: 'RIGHT' }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  for (const op of b.allyUnits) op.atkCd = 999;
  const spawn = () => h.spawn('enemy_1046_agent', { pos: [10, 6], mods: { speedMul: 0, hpMul: 100, defMul: 0 } });
  const hits = [], log = [];
  b.on('statusApplied', c => { if (c.status === 'reveal' || c.status === 'cold') log.push([c.target.id, c.status, c.duration]); });
  b.on('hit', ({ target, dmg }) => {
    if (!dmg.tags.includes('svash2')) return;
    log.push([target.id, 'slash']);
    hits.push({ target, dmg, cold: target.hasBuff('cold'), freeze: target.hasBuff('freeze'), reveal: target.hasBuff('reveal') });
  });
  const cast = () => {
    assert.ok(u.skill.activate('test', { free: true }));
    assert.ok(u.skill.cast);
  };
  return { ...h, u, spawn, hits, log, cast };
}

test('SilverAsh S2 attaches a signal immediately before each of six hits, including late invisible flyers', () => {
  for (const [grade, seconds, scale] of [['a', 4, 2.6], ['b', 5, 3.2]]) {
    const { b, u, cast, step, spawn, hits, log } = field({ grade });
    cast();
    const flyer = spawn();
    flyer.motion = 'FLY';
    b.addBuff(flyer, { key: 'hidden', flags: { stealth: true }, mods: { taunt: 5 } });
    for (let i = 0; i < 6; i++) spawn();
    step(8);
    assert.deepEqual(log, []);
    step(10);
    assert.equal(hits.length, 6);
    assert.equal(hits[0].target, flyer);
    assert.deepEqual(log, hits.flatMap(({ target: t }) => [[t.id, 'cold', seconds], [t.id, 'reveal', seconds], [t.id, 'slash']]));
    assert.ok(hits.every(c => c.cold && c.reveal && Math.abs(c.dmg.amount - u.s.atk * scale) < 1e-6));
    assert.equal(b.errorCount, 0);
  }
});

test('earlier Cold pairs into freeze; immunity, dodge and lethal damage respect individual signals', () => {
  const { b, spawn, cast, step, hits } = field();
  const [cold, immune, dodge, dead] = Array.from({ length: 4 }, spawn);
  b.applyStatus(cold, 'cold', { duration: 3 });
  b.on('beforeStatus', c => { if (c.target === immune && c.status === 'cold') c.cancel = true; });
  b.addBuff(dodge, { key: 'avoid', mods: { dodgePhys: 1 } });
  dead.hp = 1;
  cast();
  step(18);
  assert.equal(hits.length, 4);
  assert.ok(hits.every(c => c.reveal));
  assert.ok(hits.find(c => c.target === cold).freeze);
  assert.ok(!hits.find(c => c.target === immune).cold && immune.hp < immune.s.maxHp);
  assert.ok(hits.find(c => c.target === dodge).cold && dodge.hp === dodge.s.maxHp);
  assert.ok(hits.find(c => c.target === dead).cold && !dead.alive);
  assert.equal(b.errorCount, 0);
});

test('interrupting before the event leaves no slash; changing life during signal skips the rest', () => {
  for (const interrupted of [true, false]) {
    const { b, u, spawn, cast, hits, step, log } = field();
    const e = spawn();
    b.on('statusApplied', c => { if (c.target === e && c.status === 'cold') e.deploySeq++; });
    cast();
    step(4);
    if (interrupted) u.skill.stop();
    step(18);
    assert.deepEqual(hits, []);
    assert.deepEqual(log, interrupted ? [] : [[e.id, 'cold', 4]]);
    assert.equal(b.errorCount, 0);
  }
});

test('delegated slashes and other rules still attach Cold after damage', () => {
  for (const opts of [{ delegated: true }, { round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const { b, unit, spawn, cast, step, hits } = field(opts);
    const e = spawn();
    if (opts.delegated) {
      const a = unit(2);
      b.retreat(a);
      a.mem.svashCasts = 1;
      assert.ok(b.redeploy(a, { free: true }));
    } else {
      cast();
      step(18);
    }
    assert.equal(hits.length, 1);
    assert.ok(!hits[0].cold && !hits[0].reveal);
    assert.ok(e.hasBuff('cold') && e.hasBuff('reveal'));
    assert.equal(b.errorCount, 0);
  }
});
