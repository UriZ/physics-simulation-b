/**
 * The core's public surface: SPEC §2, exactly, and nothing surprising.
 *
 * §1.3 makes this the only module the UI may import, and §2 fixes the names and signatures —
 * `factory/gates/fixtures/api.conformance.ts` type-checks them against a transcription of §2 and
 * `factory/gates/fixtures/runtime-probe.ts` imports this file in **bare Node**, which is how the
 * "no DOM anywhere in the core" rule is enforced by execution rather than by grep.
 *
 * The four extras below are sanctioned by §2 ("you may export additional things") and each has a
 * named consumer: `Material`/`MaterialTable` are the scene material table's value type, the
 * `Scene*` types are §3 plus the exactness block (ADR-011), and `createWorldImpl`/`loadSceneImpl`
 * return the same world with `diagnostics()` and `editBody()` visible — which is what `ui-dev`
 * needs for the §5 debug overlay and the inspector, and what the oracle reads to check that
 * untrusted input was reported rather than thrown.
 */
export type {
  Vec2, ShapeDesc, BodyDesc, BodyState, Region, FieldDesc, JointDesc, RuleAction, RuleDesc,
  EventName, SimEvent, WorldOptions, WorldStats, World, Material, MaterialTable,
} from './types'
export type { Scene, SceneWorld, SceneJoint, SceneState, BodyRuntimeState, JointRuntimeState }
  from './world/scene-types'
export type { WorldInternal } from './world/world'
export type { BodyEdit } from './world/mutate'
export type { EventBus } from './events/bus'

import type { World, WorldOptions } from './types'
import type { Scene } from './world/scene-types'
import { createWorldImpl, loadSceneImpl } from './world/world'

export { createWorldImpl, loadSceneImpl }
export { createEventBus } from './events/bus'

/** §2: a new empty world. Defaults are gravity `{0, -9.81}`, `fixedTimeStep` 1/60, `seed` 0. */
export function createWorld(options?: WorldOptions): World {
  return createWorldImpl(options)
}

/**
 * §2/§3: a world built from a scene. Never throws on bad input — an unparseable entry is skipped
 * and reported through `diagnostics()` (§7.3) — and prefers the scene's `state` block over its
 * descs when it is present, which is what makes `serialize()` → `loadScene()` exact.
 */
export function loadScene(scene: Scene, options?: WorldOptions): World {
  return loadSceneImpl(scene, options)
}
