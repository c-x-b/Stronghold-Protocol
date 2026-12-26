import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData, battleStore } from '../../server/sim/content/support/index.js';
import { installItem } from '../../server/sim/content/items/battle.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field(item, { grade = 'a', lent = false, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const raw = getVersionData(version);
  setGameData(raw);
  const id = 'chess_item_' + item + '_e_' + grade;
  const h = makeBattle({ data: new DataSource(raw), modeId: 'mode_multi_abyss', round: 8, autoFinish: false,
    units: [{ uid: 1, row: 10, col: 3, chessId: 'chess_char_1_07_a', skillIndex: 1, items: lent ? [] : [id] }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.skill.opReadyAt = Infinity;
  u.atkCd = 999;
  const grant = lent ? installItem(b, u, id, { lent }) : [...battleStore(b, 'items:rt').grants.get(u).values()][0];
  const enemy = (col = 6) => h.spawn('enemy_1046_agent', { pos: [10, col], mods: { speedMul: 0, hpMul: 100 } });
  const events = [];
  b.on('statusApplied', ({ source, target, status, duration }) => {
    if (source === u) events.push([target.id, status, duration]);
  });
  const hit = (target, amount = 1) => b.dealDamage({ source: u, target, amount, type: 'true', isSkill: true });
  const check = () => { h.invariants(); assert.equal(b.errorCount, 0); };
  return { ...h, u, grant, enemy, hit, events, check };
}

test('silence begins only on impact, once on the original target, with resistance intact', () => {
  for (const grade of ['a', 'b']) for (const lost of [false, true]) {
    const { u, b, enemy, events, check } = field('3_07', { grade });
    const e = enemy();
    assert.equal(u.s.res - u.base.res, grade === 'a' ? 20 : 30);
    assert.ok(b.forceAttack(u, [e]));
    assert.equal(b.projectiles.list.length, 1);
    b.projectiles.update(b.dt);
    assert.deepEqual(events, []);
    if (lost) { b.kill(e); enemy(); }
    for (let i = 0; i < 8; i++) b.projectiles.update(b.dt);
    assert.equal(b.projectiles.list.length, 0);
    assert.deepEqual(events, lost ? [] : [[e.id, 'silence', 5]]);
    check();
  }
});

test('silence applies to each output, including splash and skills, before shield absorption', () => {
  const { b, u, grant, hit, enemy, events, check } = field('3_07');
  const targets = [enemy(), enemy(), enemy()];
  b.addBuff(targets[0], { key: 'block', shieldHits: 1 });
  assert.equal(hit(targets[0]), 0);
  for (const target of targets.slice(1)) b.dealDamage({ source: u, target, amount: 1, type: 'arts', isSplash: true });
  assert.deepEqual(events, targets.map(t => [t.id, 'silence', 5]));
  const immune = enemy();
  immune.def = { ...immune.def, immune: new Set(['silence']) };
  hit(immune);
  const t = enemy();
  b.dealElementDamage({ source: u, target: t, amount: 1, element: 'neural' });
  b.dealHPLose({ source: u, target: t, amount: 1, tags: ['bond:egir:devour'] });
  b.dealDamage({ source: null, credit: u, target: t, amount: 1, type: 'true' });
  b.on('hit', c => { if (c.target === t) c.dmg.cancel = true; });
  hit(t);
  grant.dispose();
  hit(targets[0]);
  assert.equal(events.length, 3);
  check();
});

test('lent equipment and non-regulation fields still apply silence at attack time', () => {
  for (const opts of [{ lent: true }, { round: 14 }, { modeId: 'mode_multi_normal' }]) {
    const { u, b, enemy, events, hit, check } = field('3_07', opts);
    const e = enemy();
    hit(e);
    assert.deepEqual(events, []);
    assert.ok(b.forceAttack(u, [e]));
    assert.deepEqual(events, [[e.id, 'silence', 5]]);
    check();
  }
});
