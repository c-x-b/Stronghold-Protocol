import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

after(() => { setGameData(null); resetData(); });

function field({ version = 'act3autochess@V3_1_1', grade = 'a', ...opts } = {}) {
  const d = getVersionData(version);
  setGameData(d);
  const h = makeBattle({ data: new DataSource(d), modeId: 'mode_multi_abyss', round: 6, autoFinish: false,
    units: ['5_20_' + grade, '5_20_b', '1_06_a'].map((id, i) => ({
      uid: i + 1, chessId: 'chess_char_' + id, row: 10, col: 4 + i, skillIndex: 0,
    })), ...opts });
  const { b, unit } = h;
  b.start();
  const u = unit(1);
  const prosts = b.spawnToken(u, 'token_10050_monstr_prosts', 11, 4, {});
  return { ...h, u, other: unit(2), guard: unit(3), prosts };
}

test('Mon3tr checks the healed character ID only for her own speed grant', () => {
  for (const grade of ['a', 'b']) for (const name of ['u', 'other', 'prosts', 'guard']) {
    const h = field({ grade });
    const { b, u, other, guard, prosts } = h;
    const patient = h[name];
    assert.equal(other.def.charId, u.def.charId);
    assert.equal(prosts.defId, 'token_10050_monstr_prosts');
    const units = [u, other, guard, prosts];
    const base = units.map(a => a.s.aspd);
    const { attack_speed: speed, buff_duration: duration } = u.def.talents[1].bb;
    patient.hp -= 10;
    assert.equal(b.heal(u, patient, 1), 1);
    units.forEach((a, i) => {
      const gain = a === patient || (a === u && patient !== other);
      assert.equal(a.s.aspd, base[i] + (gain ? speed : 0));
      if (gain) assert.equal(a.findBuff('talent:monstr:aspd').timeLeft, duration);
    });
    assert.equal(b.errorCount, 0);
  }
});

test('outside the regular board or on a borrowed kit a second copy still buffs the source', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_multi_normal' }, { version: 'act3autochess@V3_1' },
    { borrowed: 'diyFor' }, { borrowed: 'standInFor' }]) {
    const { b, u, other } = field(opts);
    if (opts.borrowed) u.def = { ...u.def, [opts.borrowed]: 'other' };
    other.hp -= 10;
    b.heal(u, other, 1);
    assert.ok(other.s.aspd > 100);
    assert.ok(u.s.aspd > 100);
  }
});
