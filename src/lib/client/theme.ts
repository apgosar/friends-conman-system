'use client'

import { useSyncExternalStore } from 'react'
import { BROWSER_BAR, DEFAULT_THEME, PREFERS_LIGHT, THEME_KEY, parseChoice, resolveTheme, type Theme, type ThemeChoice } from '@/lib/theme'

// The choice lives in the browser (read after hydration, so server and client markup match). When the browser keeps nothing
// (storage blocked), it lasts until the page is reloaded.
let unsaved: ThemeChoice | null = null
const listeners = new Set<() => void>()

const readChoice = (): ThemeChoice => {
  if (unsaved) return unsaved
  try { return parseChoice(localStorage.getItem(THEME_KEY)) } catch { return DEFAULT_THEME }
}
const readTheme = (): Theme => resolveTheme(readChoice(), window.matchMedia(PREFERS_LIGHT).matches)

/** Puts the current theme on the page: the attribute the stylesheet reads, and the colour of the browser's own bar. */
export function applyTheme() {
  const theme = readTheme()
  document.documentElement.setAttribute('data-theme', theme)
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BROWSER_BAR[theme])
}

const changed = () => { applyTheme(); listeners.forEach((cb) => cb()) }
const onStorage = (e: StorageEvent) => { if (e.key === THEME_KEY || e.key === null) changed() } // chosen in another tab

function subscribe(cb: () => void) {
  if (listeners.size === 0) {
    window.addEventListener('storage', onStorage)
    window.matchMedia(PREFERS_LIGHT).addEventListener('change', changed)
  }
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
    if (listeners.size > 0) return
    window.removeEventListener('storage', onStorage)
    window.matchMedia(PREFERS_LIGHT).removeEventListener('change', changed)
  }
}

export function setThemeChoice(choice: ThemeChoice) {
  try { localStorage.setItem(THEME_KEY, choice); unsaved = null } catch { unsaved = choice }
  changed()
}

/** What the person picked: Light, Dark or Same as device. */
export const useThemeChoice = (): ThemeChoice => useSyncExternalStore(subscribe, readChoice, () => DEFAULT_THEME)

/** What is on screen now. Only for colours CSS cannot reach (a canvas, a status colour in a style): the rest follows the tokens. */
export const useTheme = (): Theme => useSyncExternalStore(subscribe, readTheme, () => DEFAULT_THEME)
