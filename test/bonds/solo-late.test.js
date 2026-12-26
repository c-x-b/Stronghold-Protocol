import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

const lappland = 'chess_char_1_18_a';
function field({ cards = [lappland], active = true, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const units = cards.map((chessId, i) => ({ uid: i + 1, chessId, skillIndex: 1, row: 10, col: 3 + i }));
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 4, autoFinish: false, units,
    bonds: { soloShip: { count: new Set(cards).size, active, tier: active ? 1 : 0, layers: 0 } }, ...opts });
  const { b } = h;
  const events = [];
  b.on('deploy', ({ unit }) => events.push(['deploy', unit.uid, unit.skill.spTotal, !!unit.findBuff('bond:soloShip')]), { priority: -999 });
  b.on('spGain', ({ unit, reason, amount }) => events.push([reason, unit.uid, amount, b.tickCount]));
  b.start();
  const u = h.unit(1);
  const renew = () => {
    b.retreat(u);
    assert.ok(b.redeploy(u, { free: true }));
  };
  return { ...h, u, sk: u.skill, events, renew };
}

test('Solo applies stats on enable and grants 15 SP once per Lappland during preparation', () => {
  const { b, sk, unit, step, events } = field({ cards: [lappland, lappland] });
  assert.equal(sk.spCost, 27);
  assert.deepEqual(events, [['deploy', 1, 0, true], ['init', 1, 15, 0], ['deploy', 2, 0, true], ['init', 2, 15, 0]]);
  step(3);
  assert.equal(sk.spTotal, 15);
  assert.equal(unit(2).skill.spTotal, 15);
  assert.equal(events.length, 4);
  assert.equal(b.errorCount, 0);
});

test('redeployment waits for the first object update, respects capacity and cannot replay a full-bar grant', () => {
  for (const amount of [0, 21, 27]) {
    const { b, u, sk, step, renew } = field();
    renew();
    assert.equal(sk.spTotal, 0);
    const before = [];
    b.addBuff(u, { key: 'sample', duration: 1 / 30, onTick() { before.push(sk.spTotal); } });
    sk.setSpTotal(amount);
    b.releaseBlocked(u);
    step();
    assert.equal(before[0], amount);
    assert.equal(sk.spTotal, Math.min(27, amount + 15));
    sk.setSpTotal(0);
    step(5);
    assert.equal(sk.spTotal, 0);
    assert.equal(b.errorCount, 0);
  }
});

test('withdrawal and same-frame replacement cannot carry a pending Solo gain into a new life', () => {
  const { b, sk, u, step, renew, events } = field();
  renew();
  b.retreat(u);
  step();
  assert.equal(events.filter(e => e[0] === 'init').length, 1);
  assert.ok(b.redeploy(u, { free: true }));
  b.on('spGain', renew, { once: true });
  step();
  assert.equal(sk.spTotal, 0);
  step();
  assert.equal(sk.spTotal, 15);
  assert.equal(b.errorCount, 0);
});

test('an inactive Solo bonus grants nothing and older boards retain their immediate SP', () => {
  const { events, sk } = field({ cards: [lappland, 'chess_char_1_02_a'], active: false });
  assert.ok(!events.some(e => e[0] === 'init'));
  assert.equal(sk.spTotal, 0);
  for (const opts of [{ round: 14 }, { modeId: 'mode_single_18' }]) {
    const old = field(opts);
    assert.equal(old.events.find(e => e[0] === 'deploy')[2], 15);
    assert.equal(old.sk.spTotal, 15);
  }
  const prior = field({ version: 'act3autochess@V3_1', cards: ['chess_char_1_02_a'] });
  assert.equal(prior.events.find(e => e[0] === 'deploy')[2], 24);
});

test('the preparation grant precedes natural SP recovery', () => {
  const { sk, events, b } = field({ cards: ['chess_char_1_19_a'] });
  assert.equal(sk.spType, 'time');
  assert.equal(events[0][2], 5);
  assert.equal(events[1][0], 'init');
  assert.equal(events[2][0], 'time');
  assert.equal(sk.spTotal, 22);
  assert.equal(b.errorCount, 0);
});
