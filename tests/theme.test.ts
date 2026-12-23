import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BROWSER_BAR, THEME_KEY, THEME_SCRIPT, parseChoice, resolveTheme, type Theme } from '@/lib/theme'
import { parkingColor, unitColors } from '@/lib/status'

// ── Which theme is shown ──

describe('the theme a person sees', () => {
  it('is dark until they choose, and whenever what is stored makes no sense', () => {
    for (const stored of [null, undefined, '', 'blue', 'LIGHT']) expect(parseChoice(stored)).toBe('dark')
    for (const choice of ['light', 'dark', 'system']) expect(parseChoice(choice)).toBe(choice)
  })

  it('follows the device only when they chose "Same as device"', () => {
    expect(resolveTheme('system', true)).toBe('light')
    expect(resolveTheme('system', false)).toBe('dark')
    expect(resolveTheme('dark', true)).toBe('dark')
    expect(resolveTheme('light', false)).toBe('light')
  })
})

describe('the script that runs before the page is painted', () => {
  afterEach(() => vi.unstubAllGlobals())

  const run = (stored: string | null | Error, deviceIsLight: boolean) => {
    const attrs: Record<string, string> = {}
    const meta = { name: '', content: '' }
    const page = { documentElement: { setAttribute: (k: string, v: string) => { attrs[k] = v } }, createElement: () => meta, head: { appendChild: () => {} } }
    const storage = { getItem: (key: string) => { if (stored instanceof Error) throw stored; return key === THEME_KEY ? stored : null } }
    new Function('document', 'localStorage', 'matchMedia', THEME_SCRIPT)(page, storage, () => ({ matches: deviceIsLight }))
    return { theme: attrs['data-theme'], bar: meta }
  }

  it('decides the same as the app does', () => {
    for (const stored of [null, 'blue', 'light', 'dark', 'system']) for (const device of [true, false]) {
      const theme = resolveTheme(parseChoice(stored), device)
      expect(run(stored, device)).toEqual({ theme, bar: { name: 'theme-color', content: BROWSER_BAR[theme] } })
    }
  })

  it('shows dark when the browser blocks storage', () => {
    expect(run(new Error('blocked'), true).theme).toBe('dark')
  })
})

// ── The colours ──

const css = readFileSync(join(process.cwd(), 'src', 'styles', 'tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const tokens = (selector: RegExp) => Object.fromEntries([...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter((m) => selector.test(m[1].trim()))
  .flatMap((m) => [...m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((t) => [t[1], t[2].trim()])))
const dark = tokens(/^:root$/)
const lightOnly = tokens(/^\[data-theme='light'\]$/)
const themes: Record<Theme, Record<string, string>> = { dark, light: { ...dark, ...lightOnly } }

type Rgba = [number, number, number, number]
const parse = (value: string): Rgba => {
  const hex = /^#([0-9a-f]{6})$/i.exec(value)
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1) as Rgba
  const rgba = /^rgba?\(([^)]+)\)$/.exec(value)
  if (!rgba) throw new Error(`Not a colour: ${value}`)
  const [r, g, b, a = 1] = rgba[1].split(',').map(Number)
  return [r, g, b, a]
}
const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as Rgba
const luminance = (c: Rgba) => c.slice(0, 3).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 })
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
const contrast = (text: Rgba, back: Rgba) => {
  const [hi, lo] = [luminance(text), luminance(back)].sort((a, b) => b - a)
  return (hi + 0.05) / (lo + 0.05)
}

describe('light theme colours', () => {
  const t = themes.light
  const surfaces = ['--bg-app', '--bg-surface', '--bg-card', '--bg-card-hover', '--bg-input']
  const status = ['primary', 'success', 'warning', 'danger', 'info', 'orange']
  const unreadable = (pairs: { name: string; text: string; back: Rgba }[]) =>
    pairs.map((p) => ({ name: p.name, ratio: contrast(parse(p.text), p.back) })).filter((p) => p.ratio < 4.5).map((p) => `${p.name} ${p.ratio.toFixed(2)}`)

  it('has the tokens to check', () => expect(Object.keys(lightOnly).length).toBeGreaterThan(60))

  it('only changes tokens the dark theme has', () => {
    expect(Object.keys(lightOnly).filter((name) => !(name in dark))).toEqual([])
  })

  it('has its own value for every colour, unless it is the same on purpose (paper, labels on a photo, text on a solid button)', () => {
    const same = /^--(on-image-|bg-paper|text-on-paper|switch-knob|text-on-primary)/
    const missing = Object.entries(dark).filter(([name, value]) => /#|rgba?\(/.test(value) && !same.test(name) && !(name in lightOnly))
    expect(missing.map(([name]) => name)).toEqual([])
  })

  it('text is readable on every surface', () => {
    const text = ['--text-primary', '--text-secondary', '--text-muted', ...status.map((s) => `--color-${s}`)]
    expect(unreadable(text.flatMap((n) => surfaces.map((s) => ({ name: `${n} on ${s}`, text: t[n], back: parse(t[s]) }))))).toEqual([])
  })

  it('badges and alerts are readable on their own tint', () => {
    expect(unreadable(status.flatMap((s) => ['--bg-card', '--bg-app'].map((under) => (
      { name: `${s} on its tint on ${under}`, text: t[`--color-${s}`], back: over(parse(t[`--color-${s}-light`]), parse(t[under])) }
    ))))).toEqual([])
  })

  it('white text is readable on solid buttons', () => {
    const solid = ['--color-primary', '--color-primary-hover', '--color-success', '--color-success-hover', '--color-danger', '--color-danger-hover', '--bv-inquiry', '--bv-expiring']
    expect(unreadable(solid.map((s) => ({ name: s, text: t['--text-on-primary'], back: parse(t[s]) })))).toEqual([])
  })

  it('unit and parking status colours are readable: the unit number on its block, a tag on its background, a figure on a card', () => {
    const card = parse(t['--bg-card'])
    expect(unreadable([
      ...Object.entries(unitColors('light')).flatMap(([s, c]) => [
        { name: `${s} number`, text: '#ffffff', back: parse(c.top) },
        { name: `${s} tag`, text: c.ink, back: parse(c.soft) },
        { name: `${s} figure`, text: c.hex, back: card },
      ]),
      ...['AVAILABLE', 'SOLD', 'ALLOTTED'].map((s) => ({ name: `parking ${s} tag`, text: parkingColor('light', s).ink, back: parse(parkingColor('light', s).soft) })),
    ])).toEqual([])
  })

  it('both themes know the same statuses, and the browser bar matches the page', () => {
    expect(Object.keys(unitColors('light'))).toEqual(Object.keys(unitColors('dark')))
    for (const theme of ['light', 'dark'] as const) expect(themes[theme]['--bg-app']).toBe(BROWSER_BAR[theme])
  })
})
