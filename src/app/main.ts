/**
 * Entry point. Build the DOM, construct the app, mount the §7.1 hook, start the frame loop.
 *
 * The order matters in exactly one respect: `window.__sim` is assigned **before** the first
 * `?scene=` fetch is awaited, so a driving script that loads the page and immediately reads
 * `window.__sim.version` finds it. §7.1 says "as soon as the app is interactive", and the app is
 * interactive with its default scene the moment the loop starts — waiting for a network fetch
 * first would make the hook's availability depend on whether a URL parameter was present.
 *
 * There is **no `import.meta.env.DEV` guard** anywhere in this file or in `hook.ts`. §7.1
 * requires the hook in the dev server *and* in the production build, and a conditional mount is
 * the standard way that requirement gets missed.
 *
 * The top-level `catch` is not defensive decoration: §7.3 counts an uncaught exception, and a
 * failure to construct the app would otherwise leave an empty page and a red console. If it
 * happens, the page says so in plain text.
 */
import './style.css'
import { App } from './app'
import { mountHook } from './hook'
import { buildShell } from './ui'

function boot(): void {
  const mount = document.getElementById('app')
  if (mount === null) throw new Error('#app is missing from index.html')

  const shell = buildShell(mount)
  const app = new App(shell)

  mountHook(app)
  app.observeResize()
  app.start()

  // Awaited after the hook is mounted and the loop is running, so a slow or missing scene file
  // cannot delay the app becoming interactive. Its own failures land in the status line.
  void app.loadFromUrl()
}

try {
  boot()
} catch (err) {
  const message = err instanceof Error ? err.message : String(err)
  const mount = document.getElementById('app') ?? document.body
  mount.textContent = `The sandbox failed to start: ${message}`
  mount.setAttribute('style', 'padding:24px;font:14px system-ui;color:#ff6b6b')
}
