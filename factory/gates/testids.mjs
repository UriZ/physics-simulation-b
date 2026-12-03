/**
 * §7.2 static check for the twenty required data-testid strings, plus the §7.1 hook surface.
 * Cheap: no browser, no build. Catches the typo class of failure in under a second, which is
 * why it runs on every app-stage handoff rather than waiting for the browser gate.
 */
import { walk, read, ok, fail } from './lib/util.mjs'

export const name = 'testids'

export const IDS = [
  'play', 'pause', 'step', 'reset', 'scene-menu', 'tool-circle', 'tool-box', 'tool-polygon',
  'tool-select', 'delete', 'inspector', 'inspector-mass', 'inspector-restitution',
  'inspector-friction', 'inspector-static', 'save-scene', 'debug-hud',
  'debug-toggle-contacts', 'debug-toggle-aabb', 'debug-toggle-velocity',
]

const HOOK = ['version', 'world', 'loadScene', 'reset', 'play', 'pause', 'stepOnce', 'isPaused',
  'stats', 'select', 'selected', 'canvas', 'worldToScreen', 'screenToWorld']

export async function run() {
  const files = walk('src', ['.ts', '.tsx', '.js', '.jsx', '.svelte', '.vue', '.html'])
    .concat(['index.html'])
  const blob = files.map(f => read(f) ?? '').join('\n')
  if (!blob.trim()) return fail('no application source found under src/')

  const missing = IDS.filter(id => !blob.includes(`"${id}"`) && !blob.includes(`'${id}'`) && !blob.includes(`=${id}`) && !blob.includes(`data-testid="${id}"`))
  const details = []
  if (missing.length) details.push('MISSING data-testid (§7.2, exact strings): ' + missing.join(' '))
  else details.push(`all ${IDS.length} §7.2 test ids present in source`)

  // §6: every scene stem must be addressable from the scene menu.
  const stems = ['01-projectile', '02-stack', '03-ramp-friction', '04-pendulum',
    '05-newtons-cradle', '06-attractor', '07-domino-rules', '08-stress-300']
  const noStem = stems.filter(s => !blob.includes(s))
  if (noStem.length) details.push('scene stems not referenced anywhere in the UI (§7.2): ' + noStem.join(' '))

  // §7.1: the hook must be assigned to window.__sim with every member.
  const mounted = /__sim\s*[=:]/.test(blob) || blob.includes('window.__sim')
  if (!mounted) details.push('window.__sim is never assigned (§7.1)')
  const hookMissing = HOOK.filter(k => !new RegExp('\\b' + k + '\\b').test(blob))
  if (hookMissing.length) details.push('SimTestHook members not found in source (§7.1): ' + hookMissing.join(' '))

  const bad = missing.length + noStem.length + hookMissing.length + (mounted ? 0 : 1)
  return bad === 0
    ? ok('§7 static surface complete: 20 test ids, 8 scene stems, __sim hook', details)
    : fail(`§7 static surface incomplete (${bad} item(s))`, details)
}
