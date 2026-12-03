/**
 * The per-body flag bits. Their own module so that `store`, `state`, `material` and `integrate`
 * can all read them without an import cycle; `store.ts` re-exports `BodyFlag` because that is
 * where `factory/contracts/bodies.md` tells consumers to import it from.
 *
 * `isolatedModules` is on, so this is an `as const` object and not a `const enum`.
 */
export const BodyFlag = { Static: 1, Sensor: 2, Asleep: 4, NeverSleep: 8 } as const
