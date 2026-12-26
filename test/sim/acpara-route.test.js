import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(resetData);
const parasite = 'enemy_9030_acpara';
const gift = 'enemy_1221_dzomg';
const victim = 'enemy_1000_gopro_2';
const upper = { start: [9, 10], checkpoints: [[9, 9], [9, 5]], end: [9, 2] };
const lower = { start: [12, 10], checkpoints: [[12, 9], [12, 6]], end: [12, 2] };

function field({ version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const h = makeBattle({
    data: new DataSource(getVersionData(version)), content: 'generic', extraContent: [enemies],
    modeId: 'mode_multi_abyss', round: 11, autoFinish: false, ...opts,
  });
  h.b.start();
  const aura = h.spawn(parasite, {
    pos: [10, 8], route: upper, ownerPlayerId: 'p1', sourcePlayerId: 'aura',
    mods: { hpMul: 2, bountyCoins: 50 },
  });
  aura.route.legIdx = 1;
  const host = h.spawn(victim, {
    pos: [10.5, 7.75], route: lower, ownerPlayerId: 'other', sourcePlayerId: 'victim', mods: { hpMul: 3 },
  });
  host.route.legIdx = 1;
  const gifts = () => h.enemies().filter(e => e.alive && e.defId === gift);
  const summon = () => {
    h.b.kill(host);
    assert.equal(gifts().length, 1);
    assert.equal(h.b.errorCount, 0);
    return gifts()[0];
  };
  return { ...h, aura, host, gifts, summon };
}

test('the gift starts where the aura holder fell and continues its unfinished route', () => {
  for (const round of [1, 13]) {
    const { aura, host, summon, invariants } = field({ round });
    const child = summon();
    assert.deepEqual([child.y, child.x], [10.5, 7.75]);
    assert.deepEqual(child.route.legs, [{ t: 'move', r: 12, c: 6 }, { t: 'move', r: 12, c: 2, final: true }]);
    assert.equal(child.route.legIdx, 0);
    assert.deepEqual([host.route.legIdx, aura.route.legIdx], [1, 1]);
    assert.equal(child.ownerId, aura.ownerId);
    assert.equal(child.sourcePlayerId, 'aura');
    assert.deepEqual(child.mods, { hpMul: 2 });
    assert.equal(child.inTotal, false);
    invariants();
  }
});

test('the remaining route snapshots the holder’s current wait, even on identical paths', () => {
  const { aura, host, summon, invariants } = field();
  for (const e of [aura, host]) {
    e.route.legs[1] = { t: 'wait', time: 5 };
    e.route.legs[2] = { t: 'move', r: 9, c: 2, final: true };
  }
  aura.route.waitLeft = 4;
  host.route.waitLeft = 0.75;
  const child = summon();
  host.route.waitLeft = 0;
  assert.deepEqual(child.route.legs, [{ t: 'wait', time: 0.75 }, { t: 'move', r: 9, c: 2, final: true }]);
  invariants();
});

test('past the last checkpoint, converging routes retain just the common destination', () => {
  const { aura, host, summon, invariants } = field();
  host.route.legs[2].r = 9;
  aura.route.legIdx = host.route.legIdx = 2;
  const child = summon();
  assert.deepEqual(child.route.legs, [{ t: 'move', r: 9, c: 2, final: true }]);
  assert.deepEqual([child.spawnY, child.spawnX], [10.5, 7.75]);
  invariants();
});

test('only a live, unsilenced parasite in range of a knock-down can summon a gift', () => {
  for (const reason of ['leak', 'outside', 'silence', 'dead', 'gift']) {
    const { b, host, aura, gifts, spawn, invariants } = field();
    if (reason === 'outside') host.x = 6.4;
    if (reason === 'silence') assert.ok(b.applyStatus(aura, 'silence', { duration: 1, force: true }));
    if (reason === 'dead') b.kill(aura);
    if (reason === 'leak') b.leak(host);
    else if (reason === 'gift') b.kill(spawn(gift, { pos: [10, 8] }));
    else b.kill(host);
    assert.equal(gifts().length, 0, reason);
    assert.equal(b.errorCount, 0);
    invariants();
  }
});

test('after one overlapping aura leaves, the remaining parasite uses the same victim route', () => {
  const { b, aura, spawn, summon, invariants } = field();
  spawn(parasite, { pos: [10, 7], route: upper, sourcePlayerId: 'second' });
  b.leak(aura);
  const child = summon();
  assert.equal(child.sourcePlayerId, 'second');
  assert.deepEqual(child.route.legs[0], { t: 'move', r: 12, c: 6 });
  invariants();
});

test('other rulesets keep using the parasite route and the victim position', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { version: 'act3autochess@V3_1_2' },
    { kind: 'unite' }, { modeId: 'mode_multi_normal' }, { round: 14 }]) {
    const child = field(opts).summon();
    assert.deepEqual([child.y, child.x], [10.5, 7.75]);
    assert.deepEqual(child.route.legs, [{ t: 'move', r: 9, c: 5 }, { t: 'move', r: 9, c: 2, final: true }]);
  }
});
