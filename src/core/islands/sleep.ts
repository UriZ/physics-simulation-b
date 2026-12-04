/**
 * The sleep policy (ADR-006). This module is the only thing in the engine that sets or clears
 * `BodyFlag.Asleep` or writes `sleepTimer`; the body store merely holds them.
 *
 * Sleep is **per island**, not per body. The top box of a settling stack dips below the
 * threshold while the boxes under it are still moving: letting it sleep there stops it pushing
 * down, the stack settles differently, and in the steady state a stack of independently
 * sleeping boxes oscillates — one wakes, shoves its neighbour, which wakes and shoves back.
 *
 * Sleep considers **both** linear and angular velocity. A linear-only threshold lets a spinning
 * body fall asleep, which is a policy bug that reads to a user as a physics bug.
 *
 * `updateSleep` runs after the solve and position integration of a sub-step, so the timer
 * measures post-solve velocity.
 */
import type { BodyStore } from '../bodies/store'
import { BodyFlag } from '../bodies/flags'
import type { IslandSet } from './build'
import { SLEEP } from './tuning'

/**
 * Per `factory/contracts/islands.md`: velocity-only, contact-blind. A static body is never a
 * candidate — "asleep" describes a dynamic body that stopped — and nor is one flagged
 * `NeverSleep`. A `NaN` velocity fails both comparisons, so a broken body never sleeps, which is
 * the safe direction.
 */
export function sleepCandidate(s: BodyStore, i: number): boolean {
  if (i < 0 || i >= s.count) return false
  if ((s.flags[i] & (BodyFlag.Static | BodyFlag.NeverSleep)) !== 0) return false
  const vx = s.vx[i], vy = s.vy[i]
  const lin = SLEEP.linearTolerance
  return vx * vx + vy * vy < lin * lin && Math.abs(s.w[i]) < SLEEP.angularTolerance
}

/**
 * Wakes one body. Out-of-range is a no-op so that callers holding a `-1` — a joint's world
 * anchor, a `islandOf` entry for a static body — need no guard of their own. Velocities are
 * deliberately left alone: waking does not invent motion.
 */
export function wakeBody(s: BodyStore, i: number): void {
  if (i < 0 || i >= s.count) return
  s.flags[i] &= ~BodyFlag.Asleep
  s.sleepTimer[i] = 0
}

/** Wakes every member of an island. `island < 0` (i.e. a static body's `islandOf`) is a no-op. */
export function wakeIsland(s: BodyStore, islands: IslandSet, island: number): void {
  if (island < 0 || island >= islands.count) return
  const start = islands.bodyStart[island], end = start + islands.bodyCount[island]
  for (let k = start; k < end; k++) wakeBody(s, islands.bodies[k])
}

/**
 * Advances every dynamic body's sleep timer, then decides per island.
 *
 * The middle step — waking an island that holds both awake and asleep members — is how the
 * contract's "a contact or joint whose other end is awake" wake source is actually enforced.
 * That source is defined over contacts and joints, which are precisely this island's edges: a
 * sleeper that a moving body has just landed on is in the same island as that body from the
 * sub-step the contact exists, so it wakes here even if the pipeline forgot to wake it on the
 * new broadphase pair. It cannot cause spurious sleeping — it only ever clears the flag.
 */
export function updateSleep(s: BodyStore, islands: IslandSet, h: number): void {
  for (let isl = 0; isl < islands.count; isl++) {
    const start = islands.bodyStart[isl], end = start + islands.bodyCount[isl]

    let anyAwake = false, anyAsleep = false
    for (let k = start; k < end; k++) {
      const i = islands.bodies[k]
      if (sleepCandidate(s, i)) s.sleepTimer[i] += h
      else s.sleepTimer[i] = 0
      if ((s.flags[i] & BodyFlag.Asleep) !== 0) anyAsleep = true
      else anyAwake = true
    }

    if (anyAwake && anyAsleep) {
      // Mixed island: the awake end of a contact or joint wakes the sleeping end. Zeroes the
      // timers too, so the island cannot re-sleep in the same sub-step it was woken in.
      wakeIsland(s, islands, isl)
      continue
    }

    let sleepable = true
    for (let k = start; k < end && sleepable; k++) {
      const i = islands.bodies[k]
      sleepable = sleepCandidate(s, i) && s.sleepTimer[i] >= SLEEP.timeToSleep
    }
    if (!sleepable) continue

    // All or nothing. Velocities go to exactly 0 so that a sleeping body's state is bit-stable
    // until something wakes it.
    for (let k = start; k < end; k++) {
      const i = islands.bodies[k]
      s.flags[i] |= BodyFlag.Asleep
      s.vx[i] = 0
      s.vy[i] = 0
      s.w[i] = 0
    }
  }
}
