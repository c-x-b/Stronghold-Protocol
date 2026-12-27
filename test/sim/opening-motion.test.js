import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { Battle } from '../../server/sim/Battle.js';
import { chessRec, flatRoutes, flatStage } from '../helpers/battleHarness.js';

after(resetData);

const current = 'act3autochess@V3_1_1';
const modeId = 'mode_multi_abyss';
const walker = 'enemy_1251_lysyta';
const { enemies } = getVersionData(current);
const h = 143165440 / 4294967296;
const close = (actual, expected, tolerance = 1e-8) =>
  assert.ok(Math.abs(actual - expected) < tolerance, actual + ' vs ' + expected);

function field({ key = walker, version = current, tag, speedMul = 1, route = flatRoutes()[0], ...opts } = {}) {
  const slot = { time: 3, routeIndex: 0, count: 1, interval: 0 };
  const data = {
    config: { version: { id: version } }, enemies,
    chess: { guard: chessRec({ id: 'guard', stats: { blockCnt: 1 } }) },
    waves: { regular: { spawns: [slot], usedBy: [{ modeId, round: 2 }] } },
  };
  const spawns = [{ ...slot, actionIndex: 0, enemyKey: key, tag, mods: { speedMul } }];
  const b = new Battle({ modeId, round: 2, waveId: 'regular', stage: flatStage(), data, routes: [route],
    spawns, content: 'none', ...opts });
  b.start();
  for (let i = 0; i < 106 && !b.enemies.length; i++) b.step();
  assert.equal(b.errorCount, 0);
  assert.equal(b.enemies.length, 1);
  const e = b.enemies[0];
  if (e.bornUntilTick >= 0) {
    assert.equal(b.tickCount, 106);
    assert.equal(e.x, e.spawnX);
    b.step();
    assert.equal(e.x, e.spawnX);
  }
  return { b, e };
}

test('regular walkers accelerate from rest after BORN on an uninterrupted first straight', () => {
  const speeds = [
    [0.35, ['1288_duskls', '1288_duskls_2', '1376_ltndru', '9031_acrefd']],
    [0.375, ['1329_cbshld_2']],
    [0.4, ['1267_nhpbr', '1267_nhpbr_2', '1305_mhslim', '1305_mhslim_2', '1361_dthrow', '1361_dthrow_2',
      '1373_ltnhor', '1375_ltnclr', '1422_lrsldr', '1422_lrsldr_2']],
    [0.45, ['1019_jshoot_2', '1043_zomsbr', '1158_divman', '1229_darmy', '1229_darmy_2', '1381_winman', '1381_winman_2', '1252_lysytb_2']],
    [0.5, ['1007_slime', '1067_snslime_2', '1071_dftman', '1166_dusbr', '1166_dusbr_2',
      '1169_duphlx', '1169_duphlx_2', '1222_dpvt', '1222_dpvt_2', '1249_lysdb_2']],
    [0.55, ['1046_agent', '1064_snsbr', '1116_liprr', '1116_liprr_2', '1168_dumage']],
    [0.7, ['1197_sfshu', '1197_sfshu_2']],
    [0.75, ['10031_cnvsld', '1195_sfyin', '1195_sfyin_2', '1251_lysyta', '1251_lysyta_2']],
    [0.85, ['1165_duhond']],
  ];
  for (const [target, keys] of speeds) for (const key of keys) {
    const { b, e } = field({ key: 'enemy_' + key });
    const q = 1 - 8 * h;
    let power = 1;
    for (let n = 1; n <= 30; n++) {
      b.step();
      power *= q;
      const distance = target * h * (n - q * (1 - power) / (1 - q));
      close(e.x, 10 - distance, 1e-7);
      assert.equal(e.y, 9);
      if (target === 0.75) assert.equal(e.x < 9.6, n >= 19);
    }
    assert.equal(b.errorCount, 0);
  }
});

test('steering force reaches 10 at 1.25 tiles per second and stays capped above it', () => {
  for (const [target, force] of [[1.2, 9.6], [1.25, 10], [1.75, 10]]) {
    const { b, e } = field({ speedMul: target / 0.75 });
    b.step();
    close(10 - e.x, force * h * h);
    b.step();
    const next = target === 1.75 ? 10 : 8 * (target - force * h);
    close(10 - e.x, (2 * force + next) * h * h);
    assert.equal(b.errorCount, 0);
  }
});

test('a pause, displacement, speed change or checkpoint ends the straight prefix permanently', () => {
  for (const key of [walker, 'enemy_1267_nhpbr_2', 'enemy_1197_sfshu', 'enemy_1329_cbshld_2', 'enemy_1254_lypa_2']) for (const kind of ['pause', 'push', 'slow', 'wait', 'stun']) {
    const route = flatRoutes()[0];
    if (kind === 'wait') route.checkpoints.push({ type: 'WAIT', time: 1 / 30 });
    const { b, e } = field({ key, route });
    b.step();
    if (kind === 'pause') {
      e.pauseUntil = b.time + 0.01;
      b.step();
    }
    if (kind === 'stun') {
      b.applyStatus(e, 'stun', { duration: 1 });
      const before = e.x;
      b.step();
      assert.equal(e.x, before);
      b.removeBuff(e, 'stun');
    }
    if (kind === 'push') assert.ok(b.displace(e, { x: -1, y: 0 }, 0.2) > 0);
    if (kind === 'slow') b.addBuff(e, { key: 'slow', mods: { moveMul: 0.5 } });
    const speed = e.def.moveSpeed / (kind === 'slow' ? 4 : 2);
    const x = e.x;
    b.step();
    close(x - e.x, speed / 30);
    b.step();
    close(x - e.x, 2 * speed / 30);
    assert.equal(b.errorCount, 0);
  }
});

test('runtime summons, other records and fields keep their previous movement', () => {
  const key = 'enemy_1249_lysdb_2';
  for (const opts of [{ version: 'act3autochess@V3_1' }, { modeId: 'mode_multi_normal' },
    { key, version: 'act3autochess@V3_1' }, { key, modeId: 'mode_multi_normal' }, { key, round: 14 },
    { key, tag: 'bounty' }, { key, enemyOverrides: { [key]: { stats: { moveSpeed: 1 } } } },
    { key: 'enemy_9039_acrefm', tag: 'bounty' }, { key: 'enemy_1191_krgrg_2' }, { key: 'enemy_1254_lypa_2', round: 14 }, { key: 'enemy_1169_duphlx_2', version: 'act3autochess@V3_1' },
    { round: 14 }, { key: 'enemy_1005_yokai' }, { key: 'enemy_1292_duskld', tag: 'bounty' }, { tag: 'bounty' }]) {
    const { b, e } = field(opts);
    const x = e.x;
    b.step();
    close(x - e.x, e.s.moveSpeed / 60);
    assert.equal(b.errorCount, 0);
  }
  const { b } = field();
  const child = b.spawnEnemy(walker, { route: flatRoutes()[0], inTotal: true });
  const extra = b.spawnEnemy(key, { route: flatRoutes()[0], inTotal: true });
  const copy = b.spawnEnemy(key, { route: flatRoutes()[0], inTotal: true, _scheduled: true, bornTicks: 1, def: { ...enemies[key] } });
  assert.equal(copy._openingMotion, undefined);
  b.step();
  close(10 - child.x, 0.025);
  close(10 - extra.x, 0.5 / 30);
  assert.equal(b.errorCount, 0);
});

test('an immediate block and voluntary retreat in the same tick end the acceleration', () => {
  const players = [{ playerId: 'p1', seat: 0, side: 'L', colOffset: 0,
    units: [{ uid: 1, chessId: 'guard', kind: 'chess', row: 9, col: 9 }], bonds: {}, playerEffects: [] }];
  for (const [key, steps, speed] of [[walker, 15, 0.75], ['enemy_1249_lysdb_2', 21, 0.5], ['enemy_1169_duphlx_2', 21, 0.5]]) {
    const { b, e } = field({ players, key });
    for (let i = 0; i < steps; i++) b.step();
    const x = e.x;
    assert.equal(e.blockedBy, null);
    assert.ok(b._checkBlock(e));
    assert.equal(e.blockedBy, b.allyUnits[0]);
    b.retreat(e.blockedBy);
    assert.equal(e.blockedBy, null);
    b.step();
    close(x - e.x, speed / 30);
    assert.equal(b.errorCount, 0);
  }
});

test('a ranged wind-up at birth does not bank acceleration for the first step after the shot', () => {
  const players = [{ playerId: 'p1', seat: 0, side: 'L', colOffset: 0,
    units: [{ uid: 1, chessId: 'guard', kind: 'chess', row: 10, col: 9 }], bonds: {}, playerEffects: [] }];
  const { b, e } = field({ key: 'enemy_1361_dthrow_2', players });
  b.step();
  assert.ok(e.swing);
  assert.equal(e.x, e.spawnX);
  for (let i = 0; i < 240 && e.x === e.spawnX; i++) b.step();
  close(e.spawnX - e.x, 0.4 / 30);
  b.step();
  close(e.spawnX - e.x, 0.8 / 30);
  assert.equal(b.errorCount, 0);
});

test('a turn onto the second leg does not start another acceleration', () => {
  const route = { motion: 'WALK', start: [9, 10], checkpoints: [[9, 9]], end: [11, 9] };
  const { b, e } = field({ key: 'enemy_1381_winman', route });
  for (let i = 0; i < 80 && e.y === 9; i++) b.step();
  assert.ok(e.y > 9);
  const y = e.y;
  b.step();
  close(e.y - y, 0.45 / 30);
  assert.equal(b.errorCount, 0);
});

test('normal ground units read the wave multiplier once at the start of a straight', () => {
  for (const key of ['enemy_1361_dthrow', 'enemy_1222_dpvt', 'enemy_1252_lysytb_2']) {
    const { b, e } = field({ key, speedMul: 1.5, content: 'full' });
    b.step();
    close(10 - e.x, e.def.moveSpeed * 0.75 * 8 * h * h);
    assert.equal(b.errorCount, 0);
  }
});

test('verified elite first lives steer only on the opening ground segment with their kit enabled', () => {
  for (const [id, target] of [
    ['1254_lypa_2', 0.6], ['1387_winshd', 0.25], ['1362_dfat', 0.35], ['1362_dfat_2', 0.35],
    ['1118_lidbox_2', 0.8], ['1010_demon', 0.425], ['1010_demon_2', 0.425],
    ['1191_krgrg', 0.35], ['1292_duskld', 0.25], ['9039_acrefm', 0.15],
  ]) {
    const key = 'enemy_' + id;
    const { b, e } = field({ key, content: 'full' });
    assert.equal(e.def.rank, 'ELITE');
    let v = 0, x = 10;
    for (let n = 1; n <= 30; n++) {
      v += (target - v) * 8 * h;
      x -= v * h;
      b.step();
      close(e.x, x, 1e-7);
    }
    const child = b.spawnEnemy(key, { route: flatRoutes()[0], inTotal: true });
    assert.equal(child._openingMotion, undefined);
    assert.equal(b.errorCount, 0);
  }
});

test('elite steering does not transfer to a new form or a different initial movement mode', () => {
  for (const kind of ['mode', 'speed', 'form', 'route']) {
    const { b, e } = field({ key: 'enemy_1292_duskld', content: 'full' });
    if (kind === 'mode') e.motion = 'FLY';
    if (kind === 'speed') b.addBuff(e, { key: 'haste', mods: { moveMul: 1.5 } });
    if (kind === 'form') e.form = 'revived';
    if (kind === 'route') {
      b.step();
      e.route.pts = null;
    }
    const x = e.x;
    b.step();
    close(x - e.x, e.s.moveSpeed / 60);
    assert.equal(b.errorCount, 0);
  }
});

test('an elite Ember knocked out before moving cannot start a second acceleration', () => {
  const { b, e } = field({ key: 'enemy_1292_duskld', content: 'full' });
  b.kill(e);
  assert.equal(e.form, 'husk');
  for (let i = 0; i < 400 && e.form === 'husk'; i++) b.step();
  assert.equal(e.form, 'revived');
  const x = e.x;
  b.step();
  close(x - e.x, e.s.moveSpeed / 60);
  assert.equal(b.errorCount, 0);
});
