/**
 * Field tunables. Both numbers exist to keep `applyFields` finite and monotone: `minRadius` is
 * the distance floor that stops a `1/0` at a radial field's own centre, and `maxDragFactor` is
 * the ceiling on how much of a velocity one sub-step of drag may remove. At `1.0` drag can take
 * a body to exactly zero and no further — a drag that overshoots zero is an energy *source*.
 */

export const FIELD = {
  minRadius: 1e-3,        // metres; radial falloff distance floor, stops a 1/0 at the centre
  maxDragFactor: 1.0,     // drag can remove at most all of the velocity in one sub-step
} as const
