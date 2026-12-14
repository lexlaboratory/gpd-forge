// GPD Forge — 2-D gamepad / keyboard navigation. GPL-3.0-or-later.
//
// The overlay's original version walked focusable elements in DOM order and mapped left/right to
// the same ±1 step as up/down. On a grid — five mode cards, a row of chips, a stepper — that means
// pressing Right and pressing Down do the same thing, and getting from a chip back up to a mode
// takes an unpredictable number of presses. This picks the nearest element in the direction you
// actually pushed, using on-screen geometry.
//
// Shared by the app shell and the overlay so both behave identically.
import { useEffect, type RefObject } from 'react'

export type Direction = 'up' | 'down' | 'left' | 'right'

/**
 * Broadcast by the main window on B / Escape (F1, 2026-09-25). The shell itself has nothing to close
 * and must never quit on B; a surface that opens over the page (the Games editor) listens for this
 * and closes itself — only while focus is inside it, so closing the palette does not close it too.
 */
export const CANCEL_EVENT = 'forge:cancel'

const FOCUSABLE = 'summary, button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

interface Box { el: HTMLElement; x: number; y: number }

const centres = (root: HTMLElement): Box[] =>
  Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter((el) => el.offsetParent !== null)
    .map((el) => {
      const r = el.getBoundingClientRect()
      return { el, x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })
    .filter((b) => b.x > 0 || b.y > 0)

/**
 * Nearest candidate in `dir`. Distance along the travel axis dominates; drift across it is
 * penalised so a press does not jump diagonally across the panel, but is not forbidden either —
 * otherwise ragged rows become dead ends.
 */
export function pickNeighbour(from: Box, boxes: Box[], dir: Direction): HTMLElement | null {
  const along = (b: Box) => (dir === 'left' ? from.x - b.x : dir === 'right' ? b.x - from.x : dir === 'up' ? from.y - b.y : b.y - from.y)
  const across = (b: Box) => (dir === 'left' || dir === 'right' ? Math.abs(b.y - from.y) : Math.abs(b.x - from.x))

  let best: HTMLElement | null = null
  let bestCost = Infinity
  for (const b of boxes) {
    if (b.el === from.el) continue
    const forward = along(b)
    if (forward <= 1) continue // strictly in the pressed direction
    const cost = forward + across(b) * 2
    if (cost < bestCost) { bestCost = cost; best = b.el }
  }
  return best
}

interface Options {
  /** B / Escape. Omit in the main window, where there is nothing to close. */
  onCancel?: () => void
  /** LB / RB (standard mapping buttons 4 and 5): step through pages. */
  onPrevPage?: () => void
  onNextPage?: () => void
  onPrevTool?: () => void
  onNextTool?: () => void
  onMenu?: () => void
  onFavorites?: () => void
  enabled?: boolean
}

export function useSpatialNav(
  rootRef: RefObject<HTMLElement | null>,
  { onCancel, onPrevPage, onNextPage, onPrevTool, onNextTool, onMenu, onFavorites, enabled = true }: Options = {},
) {
  useEffect(() => {
    if (!enabled) return
    const root = rootRef.current
    if (!root) return

    const modal = () => document.querySelector<HTMLElement>('[aria-modal="true"]')
    const move = (dir: Direction) => {
      const boxes = centres(modal() ?? root)
      if (boxes.length === 0) return
      const active = document.activeElement as HTMLElement | null
      const current = boxes.find((b) => b.el === active)
      // Nothing focused yet (the usual state when a gamepad is picked up mid-session): start at the
      // top-left rather than wherever the DOM happens to begin.
      if (!current) {
        const first = [...boxes].sort((a, b) => a.y - b.y || a.x - b.x)[0]
        first?.el.focus()
        return
      }
      const next = pickNeighbour(current, boxes, dir)
      if (next) next.focus()
      else if (dir === 'down' || dir === 'right') {
        // Wrap at the end so a pad user is never trapped at the last control.
        const sorted = [...boxes].sort((a, b) => a.y - b.y || a.x - b.x)
        sorted[0]?.el.focus()
      }
    }
    // The pad cannot send native arrow keys to a closed select or a range input.
    // Horizontal presses adjust one step, vertical presses still move between rows.
    const padMove = (dir: Direction) => {
      const el = document.activeElement
      if ((dir === 'left' || dir === 'right') && (modal() ?? root).contains(el)) {
        const delta = dir === 'left' ? -1 : 1
        if (el instanceof HTMLSelectElement && !el.disabled) {
          const index = el.selectedIndex + delta
          if (el.options[index] && !el.options[index].disabled) {
            el.selectedIndex = index
            el.dispatchEvent(new Event('change', { bubbles: true }))
          }
          return
        }
        if (el instanceof HTMLInputElement && el.type === 'range' && !el.disabled) {
          const prior = el.value
          if (el.step === 'any') return
          el.stepUp(delta)
          if (el.value !== prior) {
            el.dispatchEvent(new Event('input', { bubbles: true }))
            el.dispatchEvent(new KeyboardEvent('keyup', {
              key: delta > 0 ? 'ArrowRight' : 'ArrowLeft', bubbles: true,
            }))
          }
          return
        }
      }
      move(dir)
    }
    const activate = () => {
      const active = document.activeElement
      if (active instanceof HTMLElement && (modal() ?? root).contains(active)) active.click()
    }

    const onKey = (e: KeyboardEvent) => {
      // Never hijack arrows inside a text field or a slider — those own their own arrow keys.
      // A controller-generated Escape is dispatched on window, not on an element.
      const tag = e.target instanceof Element ? e.target.tagName.toLowerCase() : ''
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        if (e.key === 'Escape' && onCancel) { e.preventDefault(); onCancel() }
        return
      }
      const map: Record<string, Direction> = {
        ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
      }
      const dir = map[e.key]
      if (dir) { e.preventDefault(); move(dir) }
      else if (e.key === 'Escape' && onCancel) { e.preventDefault(); onCancel() }
    }
    window.addEventListener('keydown', onKey)

    // Gamepad polling with edge detection so a held button fires once.
    let raf = 0
    const prev = new Map<number, boolean>()
    const axis = { x: 0, y: 0 }
    const edge = (i: number, down: boolean) => { const was = prev.get(i) ?? false; prev.set(i, down); return down && !was }
    const poll = () => {
      const gp = !document.hidden && document.hasFocus() && Array.from(navigator.getGamepads?.() ?? []).find(Boolean)
      // In diagnostics consume every pad edge, including the release after testing.
      if (gp && !modal() && root.querySelector('[data-pad-testing]')) {
        gp.buttons.forEach((button, i) => prev.set(i, button.pressed))
        axis.x = gp.axes[0] ?? 0
        axis.y = gp.axes[1] ?? 0
      } else if (gp) {
        const b = (i: number) => !!gp.buttons[i]?.pressed
        if (edge(12, b(12))) padMove('up')
        if (edge(13, b(13))) padMove('down')
        if (edge(14, b(14))) padMove('left')
        if (edge(15, b(15))) padMove('right')
        if (edge(0, b(0))) activate()
        if (edge(1, b(1))) {
          if (modal()) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
          else onCancel?.()
        }
        const free = !modal() && !b(8)
        if (edge(4, b(4)) && free) onPrevPage?.()
        if (edge(5, b(5)) && free) onNextPage?.()
        if (edge(6, b(6)) && free) onPrevTool?.()
        if (edge(7, b(7)) && free) onNextTool?.()
        if (edge(2, b(2)) && free) onMenu?.()
        if (edge(3, b(3)) && free) onFavorites?.()
        const ax = gp.axes[0] ?? 0
        const ay = gp.axes[1] ?? 0
        if (ay > 0.6 && axis.y <= 0.6) padMove('down')
        if (ay < -0.6 && axis.y >= -0.6) padMove('up')
        if (ax > 0.6 && axis.x <= 0.6) padMove('right')
        if (ax < -0.6 && axis.x >= -0.6) padMove('left')
        axis.x = ax; axis.y = ay
      }
      raf = requestAnimationFrame(poll)
    }
    raf = requestAnimationFrame(poll)
    return () => { window.removeEventListener('keydown', onKey); cancelAnimationFrame(raf) }
  }, [rootRef, onCancel, onPrevPage, onNextPage, onPrevTool, onNextTool, onMenu, onFavorites, enabled])
}
