import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { strikeFrames, attackStand, attackWindup } from '../../server/sim/ai.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

const raw = getVersionData('act3autochess@V3_1_1');
after(resetData);
const cases = [
  ['enemy_1288_duskls', 9, 60], ['enemy_1288_duskls_2', 9, 60], ['enemy_1292_duskld', 8, 105],
];

function field(key, { version = raw.config.version.id, change, spawn, ...opts } = {}) {
  const guard = chessRec({ id: 'guard', stats: { atk: 0, maxHp: 1e6 }, attackKind: 'none', skill: null });
  const records = change ? { ...raw.enemies, [key]: { ...raw.enemies[key], ...change } } : raw.enemies;
  const data = new DataSource({ ...raw, enemies: records, chess: { guard }, config: { ...raw.config, version: { id: version } } });
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 4, autoFinish: false, content: 'generic',
    extraContent: [enemies], units: [{ uid: 1, chessId: 'guard', row: 10, col: 5 }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.atkCd = 999;
  const e = b.spawnEnemy(key, { pos: [10, 5], route: { start: [10, 9], end: [10, 2] },
    mods: { speedMul: 0 }, _scheduled: true, inTotal: true, ...spawn });
  b._checkBlock(e);
  const hits = [];
  b.on('attack', ({ attacker }) => { if (attacker === e) hits.push(b.tickCount); });
  return { ...h, e, u, hits };
}

test('Attack entry rate affects duration once and baked playback twice, including an accelerated swing', () => {
  for (const [key, wind] of cases) {
    const { e, hits, step } = field(key);
    assert.equal(strikeFrames(e.def.attackAnim.hit, 1.5, 2), wind === 9 ? 17 : 15);
    e.base.bat = 0.75;
    e.markDirty();
    const stand = attackStand(e);
    assert.equal(stand.wind, 6 / 30);
    assert.equal(stand.wind + stand.rest, 24 / 30);
    step(7);
    assert.deepEqual(hits, [6]);
    assert.equal(Math.round(e.atkCd * 30), 17);
  }
});

test('first late update counts on swing start, damage follows event, cooldown keeps the original BAT', () => {
  for (const [key, wind, period] of cases) {
    const { e, u, hits, step, b } = field(key);
    const hp = u.hp;
    step();
    assert.equal(e.swing != null, true);
    assert.equal(e.swing.at, wind);
    step(wind - 1);
    assert.deepEqual(hits, []);
    assert.equal(u.hp, hp);
    step();
    assert.deepEqual(hits, [wind]);
    assert.ok(u.hp < hp);
    assert.equal(Math.round(e.atkCd * 30), period - wind);
    assert.equal(e.atkStandUntil, 33 / 30);
    step(period + 1);
    assert.deepEqual(hits, [wind, wind + period + 1]);
    assert.equal(b.errorCount, 0);
  }
});

test('stun on the observation tick cancels the hit, one tick later only cancels the remaining stand', () => {
  for (const late of [0, 1]) {
    const { e, b, hits, step } = field('enemy_1288_duskls_2');
    step(9 + late);
    b.applyStatus(e, 'stun', { duration: 0.2, force: true });
    step();
    assert.equal(e.swing, null);
    assert.equal(e.atkStandUntil, -Infinity);
    assert.deepEqual(hits, late ? [9] : []);
    step(15);
    assert.deepEqual(hits, late ? [9] : []);
  }
});

test('losing the blocker does not restart the swing; reblocking after the miss preserves cooldown', () => {
  const { b, u, e, step, hits } = field('enemy_1288_duskls');
  step(8);
  b.retreat(u);
  step();
  assert.equal(e.blockedBy, null);
  assert.equal(e.swing != null, true);
  step();
  assert.deepEqual(hits, []);
  assert.equal(e.atkCd, 0);
  assert.ok(b.redeploy(u, { free: true }));
  b._checkBlock(e);
  assert.equal(e.blockedBy, u);
  step(60);
  assert.deepEqual(hits, [19]);
});

test('a mid-swing ASPD debuff changes the next interval without dividing the cooldown by playback rate', () => {
  const { b, e, step, hits } = field('enemy_1288_duskls');
  step(6);
  b.addBuff(e, { key: 'slow', mods: { aspd: -50 } });
  step(4);
  assert.deepEqual(hits, [9]);
  assert.equal(Math.round(e.atkCd * 30), 106);
  step(120);
  assert.deepEqual(hits, [9, 125]);
});

test('death cuts the swing and Prop stays disarmed until the default Attack resumes', () => {
  const { b, u, e, step, hits } = field('enemy_1288_duskls');
  step(9);
  b.dealDamage({ source: u, target: e, type: 'true', amount: e.hp + 1 });
  assert.equal(e.form, 'husk');
  assert.equal(attackWindup(e), 17 / 30);
  step(330);
  assert.deepEqual(hits, []);
  step();
  assert.equal(e.form, 'revived');
  assert.equal(e.swing != null, true);
  assert.equal(attackWindup(e), 9 / 30);
  step(9);
  assert.deepEqual(hits, [348]);
  assert.equal(b.errorCount, 0);
});

test('other releases, modes, rounds, replacements and unscheduled copies keep their original timing', () => {
  for (const opts of [{ version: 'act3autochess@V3_1_2' }, { modeId: 'mode_multi_normal' }, { round: 14 },
    { change: { spine: 'alternate' } }, { spawn: { _scheduled: false } }, { spawn: { def: { ...raw.enemies.enemy_1288_duskls } } }]) {
    const { e } = field('enemy_1288_duskls', opts);
    assert.equal(Object.hasOwn(e, '_attackEntrySpeed'), false);
    assert.equal(attackWindup(e), 17 / 30);
    const { wind, rest } = attackStand(e);
    assert.equal(Math.round((wind + rest) * 30), 46);
  }
});

test('without a valid baked strike event the entry rate stays unset', () => {
  const { e } = field('enemy_1288_duskls', { change: { attackAnim: { clip: 'Attack', dur: 1.5 } } });
  assert.equal(Object.hasOwn(e, '_attackEntrySpeed'), false);
  assert.equal(Math.round(attackWindup(e) * 30), 23);
});
