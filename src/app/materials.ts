/**
 * The material palette the create tools and the inspector offer.
 *
 * How a chosen material reaches the body depends on **where the material came from**, and the
 * distinction is not cosmetic.
 *
 * §3 puts the material table in the scene and the core takes it as a `loadScene` input: there is
 * no §2 call that adds an entry to a live world's table. So:
 *
 *  - **A material the current scene defines** (`fromScene: true`) is applied as
 *    `material: '<name>'` and nothing else. `resolveMaterial` looks it up in the table, and —
 *    this is the part that matters — a `setMaterial` rule action can later change it, because
 *    nothing is shadowing it.
 *  - **A built-in preset**, which the scene's table has never heard of, is applied as explicit
 *    `density`/`restitution`/`friction` overrides. Writing `material: 'rubber'` into a world whose
 *    table has no `rubber` would resolve to the §2 defaults and push "names unknown material"
 *    into `diagnostics()`: a silently wrong material plus a complaint the user never asked for.
 *
 * The cost of the second case is real and worth stating: `resolveMaterial` is **per field, body
 * override first**, so a body carrying explicit numbers is immune to a `setMaterial` rule. That
 * was measured, not reasoned about — a `setMaterial` rule firing on a body with
 * `friction: 0.9` leaves the resolved friction at 0.9 and only changes the desc's `material` key
 * (`test/app/inspector.test.ts`). Preferring the name whenever the scene defines one is what
 * keeps `07-domino-rules`-style scenes working after a UI edit.
 */
import type { BodyDesc, Material, MaterialTable } from '../core'

export interface Preset extends Material {
  name: string
  density: number
  restitution: number
  friction: number
  /**
   * True when this name is a key in the current scene's `materials` table, which is exactly when
   * it is safe — and preferable — to write `material: '<name>'` rather than explicit numbers.
   */
  fromScene: boolean
}

/**
 * The `BodyDesc` fields a chosen material contributes. A scene material contributes its *name*;
 * a built-in preset contributes numbers. See the file comment.
 */
export function materialFields(preset: Preset):
  Pick<BodyDesc, 'material' | 'density' | 'restitution' | 'friction'> {
  if (preset.fromScene) return { material: preset.name }
  return {
    density: preset.density,
    restitution: preset.restitution,
    friction: preset.friction,
  }
}

/** §2 defaults, restated: they are what an omitted field resolves to. */
export const DEFAULT_MATERIAL: Preset =
  { name: 'default', density: 1, restitution: 0.2, friction: 0.3, fromScene: false }

export const PRESETS: Preset[] = [
  DEFAULT_MATERIAL,
  { name: 'wood', density: 0.7, restitution: 0.25, friction: 0.45, fromScene: false },
  { name: 'rubber', density: 1.2, restitution: 0.85, friction: 0.9, fromScene: false },
  { name: 'steel', density: 7.8, restitution: 0.12, friction: 0.35, fromScene: false },
  { name: 'ice', density: 0.92, restitution: 0.05, friction: 0.02, fromScene: false },
  { name: 'concrete', density: 2.4, restitution: 0.1, friction: 0.7, fromScene: false },
  { name: 'bouncy', density: 0.5, restitution: 0.98, friction: 0.5, fromScene: false },
  { name: 'foam', density: 0.08, restitution: 0.3, friction: 0.6, fromScene: false },
]

/**
 * The presets plus whatever the loaded scene's table defines, with the scene winning on a name
 * clash — the scene author's `rubber` is the one that scene means, and it is also the one that a
 * `setMaterial` rule can address. Fields the table omits fall back to the §2 defaults, matching
 * `resolveMaterial`'s per-field resolution, so the numbers shown in the picker are the numbers
 * the core will use.
 */
export function paletteFor(table: MaterialTable | undefined): Preset[] {
  const out = PRESETS.map(p => ({ ...p }))
  if (table === undefined || table === null || typeof table !== 'object') return out
  for (const name of Object.keys(table).sort()) {
    const m = table[name]
    if (m === null || typeof m !== 'object') continue
    const entry: Preset = {
      name,
      density: finite(m.density, DEFAULT_MATERIAL.density),
      restitution: finite(m.restitution, DEFAULT_MATERIAL.restitution),
      friction: finite(m.friction, DEFAULT_MATERIAL.friction),
      fromScene: true,
    }
    const at = out.findIndex(p => p.name === name)
    if (at >= 0) out[at] = entry
    else out.push(entry)
  }
  return out
}

export const findPreset = (palette: Preset[], name: string): Preset =>
  palette.find(p => p.name === name) ?? DEFAULT_MATERIAL

const finite = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback
