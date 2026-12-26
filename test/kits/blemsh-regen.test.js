import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' vs ' + b);

function field({ grade = 'b', other = false, version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const source = 'chess_char_3_12_' + grade;
  const h = makeBattle({ data: new DataSource(data), modeId: 'mode_multi_abyss', round: 4, autoFinish: false,
    units: [
      { uid: 1, chessId: source, skillIndex: 1, row: 10, col: 4 },
      { uid: 2, chessId: 'chess_char_1_06_a', skillIndex: 0, row: 10, col: 5 },
      { uid: 3, chessId: other ? source : 'chess_char_3_23_a', skillIndex: 1, row: 10, col: other ? 6 : 8 },
    ], ...opts });
  const { b, unit } = h;
  b.start();
  const setAtk = (a, value) => {
    a.base.atk = value / (grade === 'a' ? 1.55 : 1.7);
    a.markDirty();
    close(a.s.atk, value);
  };
  const start = (a, atk) => {
    assert.ok(a.skill.activate('test', { free: true }));
    setAtk(a, atk);
  };
  return { ...h, u: unit(1), a: unit(2), c: unit(3), start, setAtk };
}

test('Blemishine S2 samples on each recipient’s updates 1/30/60/90 despite control', () => {
  const { b, u, a, c, start, setAtk, step } = field();
  start(u, 1000);
  close(a.s.hpRegen, 0);
  step();
  close(a.s.hpRegen, 170);
  close(u.s.hpRegen, 170);
  step(6);
  setAtk(u, 1500);
  b.addBuff(u, { key: 'stop', flags: { stun: true } });
  assert.ok(b.relocate(c, 11, 4));
  step();
  close(a.s.hpRegen, 170);
  close(c.s.hpRegen, 255);
  step(21);
  close(a.s.hpRegen, 170);
  step();
  close(a.s.hpRegen, 255);
  b.removeBuff(u, 'stop');
  for (const atk of [800, 1200]) {
    const prev = a.s.hpRegen;
    setAtk(u, atk);
    step(29);
    close(a.s.hpRegen, prev);
    step();
    close(a.s.hpRegen, atk * 0.17);
  }
  assert.equal(b.errorCount, 0);
});

test('normal S2 changes the regeneration rate even at full health or with healing blocked', () => {
  const { b, u, a, start, setAtk, step } = field({ grade: 'a' });
  b.addBuff(a, { key: 'noHeal', flags: { noHeal: true } });
  start(u, 1096);
  step();
  assert.equal(a.hp, a.s.maxHp);
  close(a.s.hpRegen, 175.36);
  a.hp -= 500;
  const before = a.hp;
  setAtk(u, 1339);
  step(15);
  assert.ok(a.hp > before && a.hp < before + 100);
  close(a.s.hpRegen, 175.36);
  step(14);
  close(a.s.hpRegen, 214.24);
  assert.equal(b.errorCount, 0);
});

test('leaving, re-entry, a new recipient life and a doll switch all re-evaluate coverage', () => {
  const { b, u, a, c, step, start, setAtk } = field();
  start(u, 1000);
  step(4);
  assert.ok(b.moveRedeploy(a, 10, 7));
  step();
  close(a.s.hpRegen, 0);
  setAtk(u, 1500);
  assert.ok(b.relocate(a, 10, 5));
  assert.ok(b.relocate(c, 11, 4));
  step();
  close(a.s.hpRegen, 255);
  close(c.s.hpRegen, 255);
  b.emit('dollSwitch', { unit: c });
  b.retreat(a);
  assert.ok(b.redeploy(a));
  setAtk(u, 500);
  step();
  assert.ok(c.trait.dollSwitching && c.s.flags.isolated);
  close(c.s.hpRegen, 0);
  close(a.s.hpRegen, 85);
  close(u.s.hpRegen, 170);
  assert.equal(b.errorCount, 0);
});

test('S2 effects stack by source, ending or replacing one on a due tick cannot refresh it', () => {
  const { b, u, a, c, step, start, setAtk } = field({ other: true });
  start(u, 1000);
  start(c, 500);
  step(29);
  close(a.s.hpRegen, 255);
  setAtk(u, 1500);
  u.skill.end('interrupt');
  close(a.s.hpRegen, 85);
  step();
  close(a.s.hpRegen, 85);
  b.retreat(c);
  assert.ok(b.redeploy(c));
  close(a.s.hpRegen, 0);
  start(c, 1000);
  step();
  close(a.s.hpRegen, 170);
  assert.equal(b.errorCount, 0);
});

test('other rulesets and borrowed skills keep the immediate legacy grant', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' },
    { borrowed: 'standInFor' }, { borrowed: 'diyFor' }]) {
    const { u, a, step, start } = field(opts);
    if (opts.borrowed) u.def = { ...u.def, [opts.borrowed]: 'other' };
    start(u, 1000);
    assert.ok(a.s.hpRegen > 0);
    step(8);
    close(a.s.hpRegen, 170);
  }
});
