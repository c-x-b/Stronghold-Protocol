import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

const raw = getVersionData('act3autochess@V3_1_1');
after(() => { setGameData(null); resetData(); });

function field({ layers = 40, version = raw.config.version.id, cost = 100, rolls = [0.2], ...opts } = {}) {
  const chess = {};
  const units = [['swiftShip'], ['swiftShip'], [], ['maniShip']].map((bonds, i) => {
    const id = 'op' + i;
    chess[id] = chessRec({ id, bonds, skill: { spCost: cost, spType: 'INCREASE_WHEN_ATTACK' } });
    return { uid: i + 1, chessId: id, row: 10, col: i + 3 };
  });
  const data = { ...raw, chess, config: { ...raw.config, version: { id: version } } };
  setGameData(data);
  const h = makeBattle({ data, units, modeId: 'mode_multi_abyss', round: 13, autoFinish: false,
    bonds: { swiftShip: { active: true, count: 2, tier: 1, layers } }, ...opts });
  const { b, unit } = h;
  b.start();
  const samples = [], requests = [], events = [];
  b.on('spGain', c => { if (c.reason === 'bond') events.push(c.amount); });
  for (const u of b.allyUnits) {
    const sk = u.skill, gain = sk.gainSp.bind(sk);
    sk.gainSp = (n, reason, ...args) => {
      if (reason === 'bond') requests.push([u.uid, n]);
      return gain(n, reason, ...args);
    };
  }
  b.rng = Object.assign(() => {
    const sample = rolls[samples.length] ?? 0.8;
    samples.push(sample);
    return sample;
  }, b.rng);
  const end = (uid = 1, sp = 0) => {
    const sk = unit(uid).skill;
    sk.setSpTotal(sp);
    assert.ok(sk.activate('test', { free: true }));
    sk.end('duration');
    assert.equal(b.errorCount, 0);
    return sk.spTotal;
  };
  return { ...h, end, samples, requests, events };
}

test('Swift rolls once per skill end before membership and layer checks', () => {
  for (const layers of [39, 40]) for (const id of [1, 3, 4]) {
    const { end, samples, requests } = field({ layers });
    end(id);
    assert.deepEqual(samples, [0.2]);
    const amounts = id === 1 ? [12] : [];
    if (layers === 40) amounts.push(15);
    assert.deepEqual(requests, amounts.map(n => [id, n]));
  }
  for (const rolls of [[0.2, 0.8], [0.8, 0.2]]) for (const next of [1, 2]) {
    const { end, requests, samples } = field({ rolls });
    end(1);
    end(next);
    const winner = rolls[0] === 0.2 ? 1 : next;
    assert.deepEqual(samples, rolls);
    assert.deepEqual(requests, [[winner, 12], [winner, 15]]);
  }
});

test('Swift alone uses the inclusive float comparison and still samples guaranteed rolls', () => {
  for (const [layers, draw, success] of [[40, 0.34, true], [40, 0.340005, true], [40, 0.34002, false],
    [228, 0.999, false], [229, 0.999, true], [300, 0.999, true]]) {
    const { end, samples } = field({ layers, rolls: [draw] });
    assert.equal(end(), success ? 27 : 0);
    assert.deepEqual(samples, [draw]);
  }
});

test('Swift requests both gains even at the cap, with zero cost, or if the first gain is rejected', () => {
  for (const [cost, sp, count] of [[100, 87, 2], [100, 88, 1], [100, 100, 0], [0, 0, 0]]) {
    const { end, requests, events } = field({ cost });
    assert.equal(end(1, sp), cost);
    assert.deepEqual(requests, [[1, 12], [1, 15]]);
    assert.equal(events.length, count);
  }
  for (const layers of [39, 40]) {
    const { b, end, requests } = field({ layers });
    b.on('spGain', c => {
      b.effectiveBondLayers = () => layers === 39 ? 40 : 39;
      c.amount = 0;
    }, { once: true });
    assert.equal(end(), layers === 39 ? 0 : 15);
    assert.deepEqual(requests, layers === 39 ? [[1, 12]] : [[1, 12], [1, 15]]);
  }
});

test('Swift does not donate to a replacement in a gain callback or roll for a death', () => {
  for (const replace of ['life', 'skill']) {
    const { b, unit, end, requests, samples } = field();
    const u = unit(1);
    b.on('spGain', () => {
      if (replace === 'skill') u.skill = unit(2).skill;
      else { b.retreat(u); b.redeploy(u, { free: true }); }
    }, { once: true });
    end();
    assert.equal(u.skill.spTotal, 0);
    assert.deepEqual(requests, [[1, 12]]);
    assert.deepEqual(samples, [0.2]);
  }
  const { b, unit, samples } = field();
  assert.ok(unit(1).skill.activate('test', { free: true }));
  b.kill(unit(1));
  assert.deepEqual(samples, []);
  const noBond = field({ bonds: {} });
  noBond.end();
  assert.deepEqual(noBond.samples, []);
});

test('other rulesets retain separate Swift rolls', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' }, { kind: 'boss' }, { round: 14 }]) {
    const { end, samples } = field(opts);
    assert.equal(end(), 12);
    assert.deepEqual(samples, [0.2, 0.8]);
  }
});
