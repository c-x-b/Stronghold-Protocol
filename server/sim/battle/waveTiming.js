// Only regular multiplayer fields with a known deployment clock use this schedule.
import { TICK } from '../constants.js';

export function regulationWave(battle) {
  return battle.kind === 'normal' && battle.modeId === 'mode_multi_abyss'
    && battle.data.raw?.config?.version?.id === 'act3autochess@V3_1_1'
    && Number.isInteger(battle.round) && battle.round >= 1 && battle.round <= 13;
}

// Client fixed step in seconds. Action timestamps are added in single precision, then waits
// are rounded separately. Rounding absolute times loses the yields between actions.
const STEP = 143165440 / 0x100000000;
const f = Math.fround;

export function scheduleWave(template, actions) {
  if (!Array.isArray(template) || !actions.length) return;
  const groups = new Map();
  for (const { spawn, index } of actions) {
    const slot = Number.isInteger(index) && template[index];
    if (!slot || slot.action || slot.routeIndex !== spawn.routeIndex || spawn.route || spawn.pos) return;
    if (!groups.has(index)) groups.set(index, []);
    groups.get(index).push(spawn);
  }

  const events = [];
  for (const [index, group] of groups) {
    const slot = template[index];
    const window = slot.count * slot.interval;
    if (!Number.isFinite(window) || window < 0 || !Number.isFinite(slot.time) || slot.time < 0) return;
    const interval = Math.max(window / group.length, window * 0.05);
    const width = f(slot.count * f(slot.interval));
    const step = Math.max(f(width / group.length), f(width * f(0.05)));
    let at = f(slot.time);
    let ownPreview = slot.autoPreviewRoute, bountyPreview = ownPreview;
    group.sort((a, b) => a.time - b.time || a.seq - b.seq);
    for (const [i, spawn] of group.entries()) {
      // Custom schedules keep their requested times. Validate the whole field before
      // changing any queued unit, including runs split around inserted bounties.
      if (f(spawn.time) !== f(slot.time + i * interval)) return;
      const bounty = spawn.tag === 'bounty';
      if (bounty ? bountyPreview : ownPreview) {
        const start = f(at - 3);
        events.push({ at: start }, { at: f(start + f(0.3)) });
        if (bounty) bountyPreview = false;
        else ownPreview = false;
      }
      events.push({ at, spawn });
      at = f(at + step);
    }
  }

  events.sort((a, b) => a.at - b.at);
  // The queue starts half a second after DP unlocks. A negative first preview runs
  // immediately but remains the origin of the next wait. Each event yields one tick.
  let tick = 15, last = Math.min(0, events[0].at);
  for (const { at, spawn } of events) {
    if (at > last) tick += Math.max(1, Math.round(f(f(at - last) / STEP)));
    if (spawn) spawn.time = tick * TICK;
    last = at;
    tick++;
  }
}
