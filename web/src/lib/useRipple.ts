const EXPAND_HOLD_MS = 160
const FADE_OUT_MS = 400
const RELEASE_EVENTS = ['pointerup', 'pointercancel', 'mouseleave'] as const

/** Mounts Material Design 3 ripple (.mtrl-ripple / .mtrl-ripple-wave) via a React 19 ref callback. */
export function rippleRef(element: HTMLElement | null): (() => void) | void {
  if (!element) return

  const doc = element.ownerDocument
  const view = doc.defaultView
  if (!view) return

  if (view.getComputedStyle(element).position === 'static') {
    element.style.position = 'relative'
  }

  const container = doc.createElement('span')
  container.className = 'mtrl-ripple'
  container.setAttribute('aria-hidden', 'true')
  element.appendChild(container)

  const disposers = new Set<() => void>()

  const onPointerDown = (event: PointerEvent) => {
    if (event.button > 0) return
    if (element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true') return

    const rect = element.getBoundingClientRect()
    const radius = Math.hypot(
      Math.max(event.clientX - rect.left, rect.right - event.clientX),
      Math.max(event.clientY - rect.top, rect.bottom - event.clientY),
    )
    const size = Math.max(rect.width, rect.height, radius * 2)
    const cx = event.clientX > 0 || event.clientY > 0 ? event.clientX - rect.left : rect.width / 2
    const cy = event.clientX > 0 || event.clientY > 0 ? event.clientY - rect.top : rect.height / 2

    const wave = doc.createElement('span')
    wave.className = 'mtrl-ripple-wave active'
    wave.style.width = `${size}px`
    wave.style.height = `${size}px`
    wave.style.left = `${cx - size / 2}px`
    wave.style.top = `${cy - size / 2}px`
    container.appendChild(wave)

    const startedAt = performance.now()
    let holdTimer: number | undefined
    let fadeTimer: number | undefined
    let released = false

    const cleanupListeners = () => {
      for (const evt of RELEASE_EVENTS) {
        doc.removeEventListener(evt, scheduleRelease)
      }
    }

    const dispose = () => {
      cleanupListeners()
      if (holdTimer !== undefined) view.clearTimeout(holdTimer)
      if (fadeTimer !== undefined) view.clearTimeout(fadeTimer)
      wave.remove()
      disposers.delete(dispose)
    }

    const startFade = () => {
      wave.classList.add('fade-out')
      fadeTimer = view.setTimeout(dispose, FADE_OUT_MS)
    }

    const scheduleRelease = () => {
      if (released) return
      released = true
      cleanupListeners()
      const elapsed = performance.now() - startedAt
      if (elapsed < EXPAND_HOLD_MS) {
        holdTimer = view.setTimeout(startFade, EXPAND_HOLD_MS - elapsed)
      } else {
        startFade()
      }
    }

    disposers.add(dispose)
    for (const evt of RELEASE_EVENTS) {
      doc.addEventListener(evt, scheduleRelease, { passive: true })
    }
  }

  element.addEventListener('pointerdown', onPointerDown, { passive: true })

  return () => {
    element.removeEventListener('pointerdown', onPointerDown)
    for (const dispose of Array.from(disposers)) {
      dispose()
    }
    container.remove()
  }
}
