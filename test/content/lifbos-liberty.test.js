import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

const regular = 'enemy_1121_lifbos', elite = 'enemy_1121_lifbos_2', common = 'enemy_1116_liprr';

function field({ version = 'act3autochess@V3_1_1', ...opts } = {}) {
  const d = getVersionData(version);
  setGameData(d);
  const h = makeBattle({ data: new DataSource(d), modeId: 'mode_multi_abyss', round: 11, autoFinish: false,
    units: [{ uid: 1, chessId: 'chess_char_1_06_a', skillIndex: 0, row: 10, col: 4 }], ...opts });
  const { b } = h;
  b.start();
  const u = h.unit(1);
  u.atkCd = 999;
  const prisoner = (id, pos = [10, 6]) => h.spawn(id, { pos, mods: { speedMul: 0 } });
  const strikes = (e, n) => {
    for (let i = 0; i < n; i++) b.emit('beforeAttack', { attacker: e, targets: [u], profile: e.profile, isSkill: false });
  };
  return { ...h, u, prisoner, strikes };
}

test('each leader can liberate prisoners born after an earlier empty broadcast', () => {
  for (const id of [regular, elite]) {
    const { b, prisoner, strikes } = field();
    const a = prisoner(id);
    assert.equal(a.s.aspd, 50);
    assert.equal(a.s.def, a.base.def + 300);
    strikes(a, 4);
    assert.equal(a.form, 'liberty');
    assert.equal(a.s.atk, a.base.atk * 1.5);
    assert.equal(a.s.def, a.base.def);
    const second = prisoner(id), c = prisoner(common), d = prisoner('enemy_1119_vofsd');
    strikes(a, 5);
    strikes(second, 3);
    assert.equal(second.form, 'warning');
    assert.ok(c.findBuff('ab:confined') && d.findBuff('ab:confined'));
    strikes(second, 1);
    for (const e of [second, c, d]) assert.equal(e.form, 'liberty');
    assert.equal(b.errorCount, 0);
  }
});

test('mutual liberation consumes both leaders, but a later independent leader still broadcasts', () => {
  const { b, prisoner, strikes } = field();
  const first = prisoner(regular), other = prisoner(elite);
  strikes(other, 3);
  strikes(first, 4);
  assert.equal(other.form, 'liberty');
  const c = prisoner(common);
  strikes(first, 5);
  strikes(other, 5);
  assert.ok(c.findBuff('ab:confined'));
  strikes(prisoner(regular), 4);
  assert.equal(c.form, 'liberty');
  assert.equal(b.errorCount, 0);
});

test('palsy spends no attack count, a block release preserves it, and death cannot broadcast', () => {
  const { b, u, step, prisoner, strikes } = field();
  const leader = prisoner(elite, [10, 4]);
  b.applyStatus(leader, 'palsy', { duration: 20, stacks: 1, source: u });
  step(45);
  assert.ok(!leader.findBuff('palsy'));
  assert.equal(leader.stats.attacks, 0);
  strikes(leader, 3);
  assert.equal(leader.form, 'warning');
  b.releaseBlocked(u);
  assert.equal(leader.blockedBy, null);
  assert.ok(b._checkBlock(leader));
  const dead = prisoner(regular), c = prisoner(common);
  strikes(dead, 3);
  b.kill(dead);
  assert.ok(c.findBuff('ab:confined'));
  strikes(leader, 1);
  assert.equal(c.form, 'liberty');
  assert.equal(b.errorCount, 0);
});

test('other rulesets retain the single battle-wide broadcast', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' }]) {
    const { prisoner, strikes } = field(opts);
    strikes(prisoner(regular), 4);
    const e = prisoner(common);
    strikes(prisoner(elite), 4);
    assert.ok(e.findBuff('ab:confined'));
  }
});
