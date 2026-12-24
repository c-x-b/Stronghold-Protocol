// V3.1.1 time recovery. One period grants one point of SP. Fractions of an unfinished
// period count towards the visible bar, but cannot be spent, donated or carried as SP.
import { FIXED_STEP } from './constants.js';

const ONE = 0x100000000;
const EPSILON = Math.round(ONE / 100000);
const STEP = FIXED_STEP * ONE;

export class NaturalSpTimer {
  constructor() {
    this.baseRate = null;
    this.period = 0;
    this.remaining = 0;
  }

  get progress() {
    return this.period ? Math.max(0, Math.min(1, 1 - this.remaining / this.period)) : 0;
  }

  // SpController.UpdateSpRecoveryPerSec resets an invalid timer. Otherwise keep the
  // elapsed time in seconds across rate changes, even if the new period is shorter.
  setRate(rate) {
    const raw = Math.round(rate * ONE);
    const period = raw > EPSILON ? Math.round(ONE * ONE / raw) : 0;
    if (period === this.period) return;
    const elapsed = this.period - this.remaining;
    this.remaining = period ? Math.max(0, period - elapsed) : 0;
    this.period = period;
  }

  // PrecisePeriodicTimer.UpdateMultiple / NextMultiple. Use integer Q32 time throughout.
  // The readiness comparison has a tolerance. Do not discard the residual on a grant:
  // at one SP/s the tenth point is at update 300, the eleventh at 331.
  advance(rate) {
    this.setRate(rate);
    if (!this.period) return 0;
    this.remaining -= STEP;
    if (this.remaining >= EPSILON) return 0;
    const extra = Math.round(-this.remaining * ONE / this.period) / ONE;
    const count = 1 + Math.max(0, Math.floor(extra));
    this.remaining += count * this.period;
    return count;
  }
}
