export interface PanelScrollState {
  lastTop: number
  anchorTop: number
  direction: 'up' | 'down' | null
}

/**
 * Computes whether a floating mobile navigation bar should hide based on
 * directional cumulative scroll travel, hysteresis, and overscroll bounce clamping.
 */
export function stepScrollAutoHide(
  state: PanelScrollState,
  rawTop: number,
  maxScroll: number,
  currentlyHidden: boolean,
): boolean {
  if (maxScroll <= 64) {
    state.lastTop = 0
    state.anchorTop = 0
    state.direction = null
    return false
  }

  const top = Math.max(0, Math.min(rawTop, maxScroll))
  const step = top - state.lastTop

  if (Math.abs(step) >= 1) {
    const nextDir: 'up' | 'down' = step > 0 ? 'down' : 'up'
    if (state.direction !== nextDir) {
      state.direction = nextDir
      state.anchorTop = state.lastTop
    }
    state.lastTop = top
  }

  if (top <= 20) {
    if (top === 0) state.anchorTop = 0
    return false
  }

  const travel = top - state.anchorTop
  if (state.direction === 'down' && travel >= 28 && top > 36) {
    return true
  }
  if (state.direction === 'up' && travel <= -18 && top < maxScroll - 12) {
    return false
  }

  return currentlyHidden
}
