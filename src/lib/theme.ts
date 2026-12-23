/**
 * Light and dark. What a person chooses (Light, Dark or Same as device) is kept in their browser; what is shown is one of
 * two themes, set as `data-theme` on <html>, and src/styles/tokens.css holds the colours of each. No React here: the root
 * layout uses the script, screens use the hooks in lib/client/theme.ts.
 */
export type Theme = 'light' | 'dark'
export type ThemeChoice = Theme | 'system'

export const THEME_KEY = 'neev.theme'
export const DEFAULT_THEME: Theme = 'dark'
export const PREFERS_LIGHT = '(prefers-color-scheme: light)'

/** The colour of the browser's own bar on a phone. The browser reads it, and it cannot resolve a CSS variable: the same as --bg-app. */
export const BROWSER_BAR: Record<Theme, string> = { dark: '#09090b', light: '#f4f4f5' }

/** What is stored may be missing or anything at all: only a choice the app knows counts. */
export const parseChoice = (stored: string | null | undefined): ThemeChoice =>
  stored === 'light' || stored === 'dark' || stored === 'system' ? stored : DEFAULT_THEME

export const resolveTheme = (choice: ThemeChoice, deviceIsLight: boolean): Theme =>
  choice === 'system' ? (deviceIsLight ? 'light' : 'dark') : choice

/** Runs in <head> before anything is painted, so a page never shows in the wrong theme first. Says the same as the two functions above. */
export const THEME_SCRIPT = `(function(){var c=null,t='${DEFAULT_THEME}';try{c=localStorage.getItem('${THEME_KEY}')}catch(e){}`
  + `if(c==='light'||c==='dark')t=c;else if(c==='system')t=matchMedia('${PREFERS_LIGHT}').matches?'light':'dark';`
  + `document.documentElement.setAttribute('data-theme',t);`
  + `var m=document.createElement('meta');m.name='theme-color';m.content=${JSON.stringify(BROWSER_BAR).replace(/"/g, "'")}[t];document.head.appendChild(m)})()`
