// enemy_dead_spawn on regular boards. The client draws each axis in Q32
// over [-0.5, 0.5], converting the unit draw to single precision first.
// The interval is exactly one tile, so the Q32 multiply is an identity.
import { roundHalfEven } from '../../detmath.js';
import { fpFromFloat, Q32_ONE } from '../../periodicTimer.js';

function offset(coord, draw) {
  const center = Math.trunc(Math.fround(coord) * Q32_ONE);
  return Math.fround((center + fpFromFloat(draw) - Q32_ONE / 2) / Q32_ONE);
}

// The map stores x=column, y=row. Check the destination flow field, independent
// of the inherited checkpoint cursor. On failure keep both original coordinates.
export function deathSpawnPosition(b, pos, route) {
  const x = offset(pos[1], b.rng());
  const y = offset(pos[0], b.rng());
  const c = roundHalfEven(x), r = roundHalfEven(y);
  const g = b.grid;
  if (!g.inRect(r, c) || !route.end) return pos;
  const field = g.flowField(route.end[0], route.end[1]);
  return field.dist[g.key(r, c)] >= 0 ? [y, x] : pos;
}
