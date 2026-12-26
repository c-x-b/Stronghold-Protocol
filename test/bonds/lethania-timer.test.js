import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { readers, close } from '../helpers/bondReaders.js';

after(() => { setGameData(null); resetData(); });

function field({ count = 3, ...opts } = {}) {
  const h = readers('lethaniaShip', { count, layers: 40, ...opts });
  const { b } = h;
  let draws = 0;
  b.rng = Object.assign(() => { draws++; return 0.99; }, b.rng);
  const notes = () => b.allyUnits.filter(u => u.kind === 'token' && u.alive);
  const summon = () => {
    b.kill(h.spawn('enemy_1046_agent', { pos: [10, 9], mods: { speedMul: 0 } }), h.a);
    return notes().at(-1);
  };
  return { ...h, notes, summon, draws: () => draws };
}

test('a new note cannot advance a Lethanien operator’s next personal layer read', () => {
  const { b, a, renew, step, add, summon } = field();
  close(a.s.atk, 1700);
  renew(a);
  close(a.s.atk, 1000);
  step(3);
  close(a.s.atk, 1700);
  add(1);
  assert.equal(summon().defId, 'enemy_9025_aclts');
  step(5);
  close(a.s.atk, 1700);
  assert.ok(b.moveRedeploy(a, 11, 4));
  step();
  close(a.s.atk, 1710);
  b.removeBuff(a, 'bond:lethania');
  step(9);
  close(a.s.atk, 1710);
  assert.equal(b.errorCount, 0);
});

test('outside regulation the common layer refresh still reaches operators', () => {
  for (const opts of [{ round: 14 }, { modeId: 'mode_single_18' }]) {
    const { a, add, step } = field(opts);
    add(1);
    step(2);
    close(a.s.atk, 1710);
  }
});
