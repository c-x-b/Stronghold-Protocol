import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { ELEMENT } from '../../server/sim/constants.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

const normal = 'chess_item_3_02_e_a', gold = 'chess_item_3_02_e_b';
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} vs ${expected}`);

function field({ version = 'act3autochess@V3_1_1', items = [normal], ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const h = makeBattle({
    data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 6, stageId: 'act3autochess_m02',
    units: [{ uid: 1, chessId: 'chess_char_3_16_a', row: 10, col: 3, skillIndex: 0, items }],
    autoFinish: false, hooks: [], ...opts,
  });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  assert.equal(u.skill.id, 'skchr_archet_1');
  const target = (col = 6) => h.spawn('enemy_1046_agent', { pos: [10, col], mods: { speedMul: 0, hpMul: 100, defMul: 0 } });
  const hit = e => b.dealDamage({ source: u, target: e, amount: 100, type: 'true' });
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, u, target, hit, check };
}

test('both scope grades exclude the radius itself, with single precision at each operation', () => {
  for (const [item, boosted, round] of [[normal, 130, 1], [gold, 150, 13]]) {
    const { target, hit, check } = field({ items: [item], round });
    const e = target();
    for (const [x, y, expected] of [
      [6, 10, 100], [6 - 2 ** -21, 10, 100], [6 + 2 ** -21, 10, boosted],
      [6 + 2 ** -23, 10, 100], // the map coordinate rounds back to 6
      [6, 10.0005, 100], [6, 10.001, boosted], // the first squared sum rounds back to 9
      [5.4, 11.8, boosted], [5.3999997, 11.8, 100],
    ]) {
      e.x = x;
      e.y = y;
      close(hit(e), expected);
    }
    check();
  }
});

test('Archetto S1 evaluates each hit at impact, including the scatter arrow', () => {
  for (const [start, end, scale] of [[5, 6, 1], [5, 6.5, 1.3], [6.25, 5.5, 1]]) {
    const { b, u, target, runUntil, check } = field();
    const e = target(start), hits = [];
    b.on('damaged', ({ source, target: victim, amount, dmg }) => {
      if (source === u) hits.push([victim.id, amount, dmg.tags.includes('archetScatter')]);
    });
    u.skill.gainSp(u.skill.spCost, 'test');
    assert.ok(runUntil(() => b.projectiles.list.some(p => p.source === u && p.target === e), 2));
    assert.deepEqual(hits, []);
    e.x = end;
    const other = target(end > 6 ? 6 : 6.5);
    assert.ok(runUntil(() => hits.length >= 2, 1));
    assert.deepEqual(hits.map(([id, , scatter]) => [id, scatter]), [[e.id, false], [other.id, true]]);
    close(hits[0][1], u.s.atk * 1.85 * scale);
    close(hits[1][1], u.s.atk * 1.35 * (end > 6 ? 1 : 1.3));
    check();
  }
});

test('the scope leaves elemental buildup and its sourceless burst unchanged', () => {
  const { b, u, target, hit, check } = field({ items: [gold] });
  const e = target(7);
  close(hit(e), 150);
  const hp = e.hp;
  const erode = amount => b.dealElementDamage({ source: u, target: e, amount, element: 'erosion' });
  erode(100);
  assert.equal(e.elem.erosion, 100);
  erode(e.gaugeMax - 100);
  close(hp - e.hp, ELEMENT.erosion.enemy.elemDamage);
  check();
});

test('no scope and other damage multipliers keep their own rules', () => {
  const baton = 'chess_item_4_12_e_a';
  for (const [items, damage] of [[[], 100], [[baton], 130], [[baton, gold], 130]]) {
    const { b, target, hit, check } = field({ items });
    const e = target();
    b.applyStatus(e, 'stun', { duration: 1 });
    close(hit(e), damage);
    e.x = 7;
    close(hit(e), items.includes(gold) ? damage * 1.5 : damage);
    check();
  }
});

test('other versions, modes and rounds retain an inclusive three-tile threshold', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }, { kind: 'unite' }, { round: 14 }]) {
    const { target, hit, check } = field(opts);
    close(hit(target()), 130);
    check();
  }
});
