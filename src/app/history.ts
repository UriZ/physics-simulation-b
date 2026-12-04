/**
 * Undo / redo (§5 SHOULD), built on the §3 round-trip rather than on per-action inverses.
 *
 * Every entry is a full `serialize()` snapshot including the `state` block, so undo is
 * `loadScene(previous)` and nothing has to know how to invert "deleted a body that three joints
 * referenced". §3 guarantees the restored world steps identically to the one that was captured,
 * which is a stronger property than any hand-written inverse would have, and it is the reason
 * undo works mid-run: the velocities, sleep timers, contact sets and warm-start impulses come
 * back with it.
 *
 * The cost is memory, bounded by `LIMIT`. A snapshot of `08-stress-300` is roughly 300 bodies ×
 * (desc + runtime state) plus the warm-start cache — measured at ~0.4 MB of JSON-shaped objects,
 * so 24 of them is single-digit megabytes. Snapshots are only taken around *user edits*; running
 * the simulation records nothing, because stepping is not an undoable action.
 */
import type { Scene } from '../core'

export const LIMIT = 24

export interface HistoryEntry {
  scene: Scene
  /** Shown in the status line: "undo: delete body b7". */
  label: string
}

export class History {
  private past: HistoryEntry[] = []
  private future: HistoryEntry[] = []

  /**
   * Records the state *before* an edit. The caller passes the snapshot it took before mutating,
   * which is why this takes a `Scene` rather than taking one itself: by the time a handler knows
   * what it did, the world has already changed.
   */
  push(scene: Scene, label: string): void {
    this.past.push({ scene, label })
    if (this.past.length > LIMIT) this.past.shift()
    // A new edit invalidates the redo branch: the usual linear-history semantics.
    this.future = []
  }

  /**
   * Swaps `current` for the previous state. The caller hands in the world's current snapshot so
   * it becomes the redo entry — that keeps the stack consistent whether or not the simulation
   * advanced between the edit and the undo.
   */
  undo(current: Scene): HistoryEntry | null {
    const entry = this.past.pop()
    if (entry === undefined) return null
    this.future.push({ scene: current, label: entry.label })
    return entry
  }

  redo(current: Scene): HistoryEntry | null {
    const entry = this.future.pop()
    if (entry === undefined) return null
    this.past.push({ scene: current, label: entry.label })
    return entry
  }

  /** Dropped on a scene load: the previous scene's history is not meaningful in a new one. */
  clear(): void {
    this.past = []
    this.future = []
  }

  get canUndo(): boolean { return this.past.length > 0 }
  get canRedo(): boolean { return this.future.length > 0 }
  get undoLabel(): string | null { return this.past.at(-1)?.label ?? null }
  get redoLabel(): string | null { return this.future.at(-1)?.label ?? null }
  get depth(): number { return this.past.length }
}
