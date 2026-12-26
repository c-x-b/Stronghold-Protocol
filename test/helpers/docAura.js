import { readers } from './bondReaders.js';

export function docField({ count = 3, second = false, ...opts } = {}) {
  const pieces = [['member', 4, 'RIGHT'], ['melee', 5, 'RIGHT']];
  if (second) pieces.push(['member', 6, 'LEFT']);
  const players = [{ playerId: 'p1', seat: 0, side: 'L',
    units: pieces.map(([chessId, col, dir], i) => ({ uid: i + 1, chessId, col, dir, row: 10 })),
    bonds: { docShip: { count, tier: count >= 3 ? 2 : 1, active: true, layers: 0 } },
  }];
  return readers('docShip', { players, ...opts });
}

export function setAttack(u, value) {
  u.base.atk = value;
  u.markDirty();
}
