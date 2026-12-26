import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ version = 'act3autochess@V3_1_1', reserve = true, marked = true, marks = 1, lethal = false, ...opts } = {}) {
  const raw = getVersionData(version);
  const member = chessRec({ id: 'member', skill: null, bonds: ['egirShip'], stats: { maxHp: 1000 } });
  const data = { ...raw, chess: { ...raw.chess, member } };
  setGameData(data);
  const players = [{
    playerId: 'p1', seat: 0, side: 'L', bandId: 'band_breakaway',
    bonds: { egirShip: { count: lethal ? 6 : 3, active: true, layers: 150 } },
    units: [
      { uid: 1, chessId: lethal ? 'member' : 'chess_char_3_11_b', row: 10, col: 5, dir: 'UP', skillIndex: 1 },
      { uid: 2, chessId: 'member', row: 10, col: 4, dir: 'RIGHT' },
      { uid: 3, chessId: 'member', row: 10, col: 6, dir: 'LEFT' },
    ].slice(0, marks + 1),
    commandMarks: marked ? [{ id: 1, uid: 1, tag: 'eff_band22' }] : [],
    commandReserves: reserve ? [{ uid: 4, chessId: 'chess_char_1_02_a', row: 10, col: 5, commandReserveFor: 1 }] : [],
  }];
  const h = makeBattle({ data, players, modeId: 'mode_multi_abyss', round: 11, autoFinish: false, hooks: [], ...opts });
  const losses = [], deaths = [];
  const { b } = h;
  b.on('damaged', ({ target, amount, dmg }) => {
    if (target.uid === 1 && dmg.tags.includes('bond:egir:devour')) losses.push(amount);
  });
  b.on('death', ({ unit, killer }) => { if (unit.uid === 1) deaths.push(killer?.uid); });
  b.start();
  if (h.unit(1).manualChecks) h.step(16);
  const source = h.spawn('enemy_1046_agent', { pos: [10, 8] });
  const hit = (target = h.unit(1)) => b.dealDamage({ source, target, type: 'true', amount: 1 });
  assert.equal(b.errorCount, 0);
  return { ...h, u: h.unit(1), hit, losses, deaths };
}

test('Breakaway ignores each devour loss, then answers the first enemy hit in the same tick', () => {
  for (const reserve of [false, true]) for (const marks of [1, 2]) {
    const { u, hit, losses, deaths, unit, invariants } = field({ reserve, marks });
    assert.equal(losses.length, marks);
    assert.ok(losses.every(amount => amount > 0));
    assert.equal(u.hp, u.s.maxHp - losses.reduce((a, n) => a + n, 0));
    assert.equal(u.skill.active, true);
    assert.deepEqual(deaths, []);
    if (reserve) assert.equal(unit(4).deployed, false);
    hit();
    assert.equal(deaths.length, 1);
    if (reserve) {
      assert.equal(u.removed, true);
      assert.equal(unit(4).deployed, true);
      hit(unit(4));
      assert.equal(unit(4).alive, true);
    }
    invariants();
  }
});

test('lethal devour keeps the killer and the six-member revival before a later swap', () => {
  const { u, losses, deaths, hit, unit } = field({ lethal: true, marks: 2 });
  assert.equal(losses.length, 1);
  assert.deepEqual(deaths, [2]);
  assert.equal(u.hp, u.s.maxHp);
  assert.equal(unit(4).deployed, false);
  hit();
  assert.equal(unit(4).deployed, true);
});

test('only marked units answer ordinary hits, and only the verified loss bypasses the mark', () => {
  const h = field({ marked: false, reserve: false });
  h.hit();
  assert.equal(h.u.alive, true);
  for (const loss of [true, false]) {
    const { b, u, unit } = field({ marks: 0 });
    const dmg = { source: u, target: u, amount: 1, type: 'true' };
    if (loss) b.dealHPLose(dmg);
    else b.dealDamage({ ...dmg, tags: ['bond:egir:devour'] });
    assert.equal(unit(4).deployed, true);
  }
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { modeId: 'mode_multi' }, { kind: 'boss' }]) {
    assert.equal(field(opts).unit(4).deployed, true);
  }
});
