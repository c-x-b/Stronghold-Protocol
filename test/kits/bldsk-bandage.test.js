import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

const raw = getVersionData('act3autochess@V3_1_1');
after(() => { setGameData(null); resetData(); });

function field({ grade = 'a', hp = 1000, sp = 4, second, version = raw.config.version.id, ...opts } = {}) {
  setGameData(raw);
  const patient = chessRec({ id: 'patient', skill: null, stats: { maxHp: 2000 } });
  const data = new DataSource({ ...raw, config: { ...raw.config, version: { id: version } }, chess: { ...raw.chess, patient } });
  const units = [
    { uid: 1, chessId: 'chess_char_4_26_' + grade, skillIndex: 0, row: 10, col: 4 },
    { uid: 2, chessId: 'patient', row: 10, col: 5 },
  ];
  if (second) units.push({ uid: 3, chessId: 'patient', row: 11, col: 5 });
  const h = makeBattle({ data, units, modeId: 'mode_multi_abyss', round: 6, autoFinish: false, hooks: [], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1), target = h.unit(2), sk = u.skill, starts = [], heals = [];
  assert.equal(sk.id, 'skchr_bldsk_1');
  assert.equal(sk.spCost, 4);
  assert.equal(target.maxHp, 2000);
  target.hp = hp;
  if (second) h.unit(3).hp = second;
  sk.gainSp(sp, 'test');
  b.on('skillStart', c => { if (c.unit === u) starts.push(b.tickCount); });
  b.on('heal', c => { if (c.source === u) heals.push([c.target.uid, c.amount]); });
  h.step();
  assert.ok(u.swing?.wind > 0);
  const release = u.swing.at;
  h.step(release - b.tickCount);
  assert.deepEqual(starts, []);
  assert.deepEqual(heals, []);
  return { ...h, sk, u, target, release, starts, heals };
}

test('Warfarin S1 includes exactly half HP, spends one charge and suppresses that heal’s attack SP', () => {
  for (const grade of ['a', 'b']) for (const hp of [999, 1000, 1001]) {
    const { sk, b, release, starts, step, heals, target, invariants } = field({ grade, hp });
    assert.equal(sk.charges, 1);
    step();
    const casts = hp <= 1000;
    assert.deepEqual(starts, casts ? [release] : []);
    assert.equal(sk.charges, casts ? 0 : 1);
    assert.equal(sk.spTotal, casts ? 0 : 5);
    assert.equal(heals.length, casts ? 2 : 1);
    if (casts) assert.deepEqual(heals[1], [2, grade === 'a' ? 300 : 380]);
    assert.equal(target.hp, hp + heals[0][1] + (heals[1]?.[1] ?? 0));
    assert.equal(b.errorCount, 0);
    invariants();
  }
});

test('only the injured ally selected for the heal receives the extra HP, including from full charges', () => {
  for (const grade of ['a', 'b']) {
    const charges = grade === 'a' ? 2 : 3;
    const { step, sk, b, target, heals, starts, invariants } = field({ grade, hp: 1001, second: 1000, sp: 4 * charges });
    assert.equal(sk.charges, charges);
    step();
    assert.equal(starts.length, 1);
    assert.deepEqual(heals.map(h => h[0]), [3, 3]);
    assert.equal(target.hp, 1001);
    assert.equal(sk.spTotal, 4 * (charges - 1));
    assert.equal(b.errorCount, 0);
    invariants();
  }
});

test('silence, insufficient SP and loss of the selected patient prevent bandaging', () => {
  for (const reason of ['silence', 'sp', 'kill', 'retreat']) {
    const { b, u, sk, target, step, starts, heals, invariants } = field({ sp: reason === 'sp' ? 3 : 4 });
    if (reason === 'silence') assert.ok(b.applyStatus(u, 'silence', { duration: 1 }));
    const lost = reason === 'kill' || reason === 'retreat';
    if (lost) b[reason](target);
    step();
    assert.deepEqual(starts, []);
    assert.equal(heals.length, lost ? 0 : 1);
    assert.equal(sk.spTotal, reason === 'silence' ? 5 : 4);
    assert.equal(b.errorCount, 0);
    invariants();
  }
});

test('other rulesets keep the strict half-HP threshold for the same skill', () => {
  for (const opts of [{ round: 14 }, { kind: 'unite' }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const { b, sk, starts, step, heals } = field(opts);
    step();
    assert.deepEqual(starts, []);
    assert.equal(heals.length, 1);
    assert.equal(sk.spTotal, 5);
    assert.equal(b.errorCount, 0);
  }
});
