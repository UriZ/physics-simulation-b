/**
 * The fields-and-joints list, with a remove button each. The other half of the §5 SHOULD field
 * and joint placement tools: a tool that can only add is not a placement tool.
 *
 * Addressing a **joint** is easy — `SceneJoint` carries the handle `id` that `jointToDesc`
 * emits, so `remove(id)` works after any number of saves and loads.
 *
 * Addressing a **field** used to be the awkward half. §2's `FieldDesc` has no `id`, so an earlier
 * `serialize()` emitted fields without one and this file addressed field *k* as `f{k}` — correct
 * only because `populate` happens to add fields in array order against a fresh counter, which a
 * reorder would have broken silently. T017 fixed it at the source: `SceneField` carries an
 * optional `id` the way `SceneJoint` already did, `serialize()` always emits it, and `pushField`
 * prefers a supplied one, so `remove(handleId)` survives a save and reload. Verified: a
 * two-field world serialises to `f0`/`f1` and `remove("f1")` leaves `f0`.
 *
 * The positional fallback in `fieldHandle` is kept for a hand-authored scene that predates the
 * change, and is the one line to delete if that ever stops mattering.
 */
import type { FieldDesc, Region, SceneJoint } from '../core'
import { button, el, trim } from './dom'

/** The handle id of the `k`th serialized field. See the file comment. */
export const fieldHandle = (field: FieldDesc & { id?: string }, k: number): string =>
  typeof field.id === 'string' ? field.id : `f${k}`

export interface ItemsHooks {
  remove(handleId: string): void
  /** Centres the view on a world point, so clicking a field finds it. */
  focus(x: number, y: number): void
}

export function renderItems(mount: HTMLElement, fields: FieldDesc[], joints: SceneJoint[],
                            hooks: ItemsHooks): void {
  const children: Node[] = []

  children.push(el('div', { class: 'note', text: `Fields (${fields.length})` }))
  if (fields.length === 0) {
    children.push(el('div', { class: 'empty', text: 'none' }))
  } else {
    fields.forEach((field, k) => {
      const id = fieldHandle(field, k)
      children.push(item(describeField(field, id), id, hooks, centreOfField(field)))
    })
  }

  children.push(el('div', { class: 'note', text: `Joints (${joints.length})` }))
  if (joints.length === 0) {
    children.push(el('div', { class: 'empty', text: 'none' }))
  } else {
    for (const joint of joints) {
      const id = typeof joint.id === 'string' ? joint.id : ''
      children.push(item(describeJoint(joint, id), id, hooks, null))
    }
  }

  mount.replaceChildren(...children)
}

function item(label: string, id: string, hooks: ItemsHooks, focus: { x: number; y: number } | null):
  HTMLElement {
  const remove = button('✕', { title: `Remove ${id}` })
  remove.disabled = id === ''
  remove.addEventListener('click', () => hooks.remove(id))
  const text = el('div', { class: 'label', text: label })
  if (focus !== null) {
    text.style.cursor = 'pointer'
    text.title = 'centre the view here'
    text.addEventListener('click', () => hooks.focus(focus.x, focus.y))
  }
  return el('div', { class: 'item', children: [text, remove] })
}

export function describeField(field: FieldDesc, id: string): string {
  const region = describeRegion(field.region)
  if (field.kind === 'uniform') {
    return `${id} uniform (${trim(field.force.x)}, ${trim(field.force.y)}) N/kg · ${region}`
  }
  if (field.kind === 'radial') {
    return `${id} radial ${trim(field.strength)} ${field.falloff ?? 'none'} · ${region}`
  }
  return `${id} drag ${trim(field.linear)}` +
         `${field.angular === undefined ? '' : ` / ${trim(field.angular)} ang`} · ${region}`
}

export function describeJoint(joint: SceneJoint, id: string): string {
  const ends = `${joint.a} → ${joint.b ?? 'world'}`
  if (joint.kind === 'revolute') {
    const motor = (joint.maxMotorTorque ?? 0) > 0
      ? ` motor ${trim(joint.motorSpeed ?? 0)} rad/s @ ${trim(joint.maxMotorTorque ?? 0)} N·m`
      : ''
    const limits = joint.limits === undefined
      ? ''
      : ` limits ${trim(joint.limits[0])}..${trim(joint.limits[1])}`
    return `${id} revolute ${ends}${motor}${limits}`
  }
  const soft = joint.stiffness === undefined || joint.stiffness === 0
    ? 'rigid'
    : `${trim(joint.stiffness)} Hz ζ${trim(joint.damping ?? 0)}`
  return `${id} distance ${ends} L=${trim(joint.length ?? 0)} ${soft}`
}

const describeRegion = (region: Region | undefined): string => {
  if (region === undefined || region.kind === 'all') return 'whole world'
  if (region.kind === 'circle') {
    return `circle r=${trim(region.radius)} @ (${trim(region.center.x)}, ${trim(region.center.y)})`
  }
  return `box (${trim(region.min.x)}, ${trim(region.min.y)})–(${trim(region.max.x)}, ${trim(region.max.y)})`
}

const centreOfField = (field: FieldDesc): { x: number; y: number } | null => {
  if (field.kind === 'radial') return field.center
  const region = field.region
  if (region === undefined || region.kind === 'all') return null
  if (region.kind === 'circle') return region.center
  return { x: (region.min.x + region.max.x) / 2, y: (region.min.y + region.max.y) / 2 }
}
