/**
 * The three sleep numbers (ADR-006). `solver-surgeon` owns them: nothing else in this module
 * hardcodes a tolerance or a duration, so retuning is a one-file change.
 */
export const SLEEP = {
  linearTolerance: 0.05,     // m/s
  angularTolerance: 0.05,    // rad/s
  timeToSleep: 0.5,          // seconds continuously below both tolerances
} as const
