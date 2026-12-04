/**
 * Narrowphase tuning. Shared constants, so the solver and the narrowphase cannot disagree about
 * the speculative margin or the slop.
 *
 * `isolatedModules` is on, so this is an `as const` object and not a `const enum`.
 */
export const COLLIDE = {
  speculativeMargin: 0.04,   // metres; manifolds are produced up to this separation (ADR-010)
  linearSlop: 0.005,         // metres of allowed overlap; shared with the solver
  polygonRadius: 0.0,        // no shape skin
} as const
