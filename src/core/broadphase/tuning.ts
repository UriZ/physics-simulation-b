/**
 * Broadphase tunables. `margin` is static fattening (it also covers the angular motion inside a
 * sub-step, which the swept bounds do not model); `sweepFactor` scales the linear sweep from
 * ADR-010. `maxPairs` is a hard ceiling on one sub-step's candidate list.
 */

export const BROAD = {
  margin: 0.01,            // metres of static fattening on every side
  sweepFactor: 1.0,        // fraction of v*h added to the swept extent (ADR-010)
  maxPairs: 1 << 16,
} as const
