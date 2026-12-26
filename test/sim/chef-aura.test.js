import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

after(resetData);
const chef = 'enemy_10229_agactr_2', ground = 'enemy_1000_gopro_2';
const aura = (src, target) => target.findBuff('reg:agactr:' + src.id);

function field({ version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const raw = getVersionData(version);
  const wall = chessRec({ id: 'wall', skill: null, stats: { blockCnt: 3, atk: 0 } });
  const h = makeBattle({
    data: { ...raw, chess: { wall } }, content: 'generic', extraContent: [enemies],
    units: [{ uid: 1, chessId: 'wall', row: 10, col: 6 }],
    modeId: 'mode_multi_abyss', round: 11, autoFinish: false, ...opts,
  });
  h.b.start();
  const put = (id, x) => {
    const pos = [10, x];
    return h.spawn(id, { pos, route: { start: pos, end: pos, steps: [{ t: 'wait', s: 999 }] } });
  };
  return { ...h, put };
}

test('chef range updates on birth, departure and re-entry between two former pulses', () => {
  const { b, put, step } = field();
  const early = put(ground, 10.5), src = put(chef, 8), late = put(ground, 5.5);
  assert.ok(aura(src, early));
  assert.ok(aura(src, src));
  const first = aura(src, late);
  assert.ok(first);
  b.applyStatus(src, 'silence', { duration: 2 });
  late.x = 5.49;
  step();
  assert.ok(!aura(src, late));
  late.x = 5.5;
  step();
  const second = aura(src, late);
  assert.ok(second && second !== first);
  src.x = 7.9;
  step();
  assert.ok(!aura(src, early));
  step(20);
  assert.equal(aura(src, late), second);
  assert.equal(b.errorCount, 0);
});

test('releasing a block keeps coverage, while changing motion at rest triggers leave and enter', () => {
  const { b, put, step, unit } = field();
  const src = put(chef, 8), t = put(ground, 6);
  step(4);
  assert.equal(t.blockedBy, unit(1));
  const before = aura(src, t);
  assert.ok(before);
  b.retreat(unit(1));
  step();
  assert.equal(t.blockedBy, null);
  assert.equal(aura(src, t), before);
  t.motion = 'FLY';
  step();
  assert.ok(!aura(src, t));
  t.motion = 'WALK';
  step();
  assert.ok(aura(src, t));
  b.addBuff(t, { key: 'hover', flags: { float: true } });
  step();
  assert.ok(!aura(src, t));
  b.removeBuff(t, 'hover');
  step();
  assert.ok(aura(src, t));
  assert.equal(b.errorCount, 0);
});

test('each chef detaches only its own effect, including on leak and same-tick range exit', () => {
  const { b, put, step } = field();
  const t = put(ground, 9), { aspd, res } = t.s;
  const a = put(chef, 8), c = put(chef, 9);
  assert.equal(t.s.aspd, aspd + 100);
  assert.equal(t.s.res, res + 50);
  a.x = 5;
  b.kill(a);
  assert.ok(!aura(a, t));
  assert.equal(t.s.aspd, aspd + 50);
  b.leak(c);
  assert.equal(t.s.aspd, aspd);
  assert.equal(t.s.res, res);
  const late = put(ground, 9);
  assert.ok(!aura(c, late));
  const d = put(chef, 9);
  b.kill(late);
  assert.ok(!aura(d, late));
  step();
  assert.equal(b.errorCount, 0);
});

test('other rulesets retain the periodic chef refresh', () => {
  for (const opts of [{ version: 'act3autochess@V3_1' }, { round: 14 }, { kind: 'boss' }, { modeId: 'mode_multi' }]) {
    const { put, step } = field(opts);
    const src = put(chef, 8), t = put(ground, 9);
    step();
    assert.ok(!aura(src, t));
    step(7);
    assert.ok(aura(src, t));
    t.x = 12;
    step();
    assert.ok(aura(src, t));
  }
});
