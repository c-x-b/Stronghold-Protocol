import { PrecisePeriodicTimer, fpFromFloat } from '../../periodicTimer.js';

// Register once per actual deployment. A move keeps the holder and its time;
// a fresh deployment discards all of the previous holder's timers.
export function watchBond(battle, unit, period, fn, firstDelay = 0) {
  const timer = new PrecisePeriodicTimer(fpFromFloat(period));
  timer.remaining = fpFromFloat(firstDelay);
  if (!unit._bondPolls) {
    unit._bondPolls = {
      entries: [],
      advance(preparing) {
        for (const entry of this.entries) {
          if (!unit.alive || !unit.deployed || unit._bondPolls !== this) break;
          if (entry.timer.advance()) battle._safe(() => entry.fn(unit, preparing), 'bondPeriod', unit);
        }
      },
    };
  }
  unit._bondPolls.entries.push({ timer, fn });
}
