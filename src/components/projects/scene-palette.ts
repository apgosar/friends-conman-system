import type { Theme } from '@/lib/theme'

/**
 * The colours of the pictures drawn on a canvas (building, car park, construction tower) that do not say a status: ground,
 * shading, outlines, labels, rings. A canvas cannot read a CSS variable, so they are here, once per theme. Status colours are in
 * lib/status.ts.
 */
interface BlockColors { fill: string; stroke: string; top: string }

export interface ScenePalette {
  groundShadow: string // under the car park and the tower, fading out to shadowEnd (the building has its own)
  shadowEnd: string
  contactShadow: string // under something lifted by the pointer
  ring: string // round the selected item
  focusRing: string
  floorLabel: string
  floorNote: string // "sold out", "full"
  building: {
    shadow: string
    plinth: [string, string]
    plinthEdge: string
    /** Added to a status colour: how solid the top is, from the lit corner to the far one. */
    topAlpha: [string, string]
    shadeLeft: string // what the two front faces fade into
    shadeRight: string
    label: string
    labelSoft: string
    labelGlow: string // behind the label of the lifted item
    markerEdge: string
  }
  parking: {
    slabFront: string
    slabSide: string
    deck: [string, string]
    deckEdge: string
    lane: string
    laneLine: string
    bayLine: string
    freeBay: string
    freeBayHover: string // "r,g,b": its strength follows the pointer
    glass: [string, string]
    pillar: [string, string]
    levelLabel: string
  }
  tower: {
    done: BlockColors
    active: BlockColors
    homeDone: BlockColors
    homePending: BlockColors
    pendingLine: string
    pendingTop: string
    pendingSide: string
    homeLine: string
    homeTop: string
    homeSide: string
    plinth: string
    plinthEdge: string
    plinthPending: string
    plinthPendingEdge: string
    floorDone: string
    floorActive: string
    floorPending: string
    noteDone: string
    noteActive: string
    notePending: string
  }
}

const dark: ScenePalette = {
  groundShadow: 'rgba(0,0,0,0.55)',
  shadowEnd: 'rgba(0,0,0,0)',
  contactShadow: 'rgba(0,0,0,0.35)',
  ring: '#ffffff',
  focusRing: '#38bdf8',
  floorLabel: '#a1a1aa',
  floorNote: '#71717a',
  building: {
    shadow: 'rgba(0,0,0,0.6)',
    plinth: ['#273246', '#0b0f17'],
    plinthEdge: 'rgba(148,163,184,0.25)',
    topAlpha: ['cc', '77'],
    shadeLeft: '#000000aa',
    shadeRight: '#000000cc',
    label: '#ffffffee',
    labelSoft: '#ffffffaa',
    labelGlow: '#000',
    markerEdge: '#0b1220',
  },
  parking: {
    slabFront: '#1b2230',
    slabSide: '#141a25',
    deck: ['#2a3140', '#353d4d'],
    deckEdge: 'rgba(148,163,184,0.35)',
    lane: '#1f2531',
    laneLine: 'rgba(250,204,21,0.55)',
    bayLine: 'rgba(241,245,249,0.75)',
    freeBay: 'rgba(74,222,128,0.42)',
    freeBayHover: '74,222,128',
    glass: ['#0b1220', '#111827'],
    pillar: ['#3b4456', '#232a37'],
    levelLabel: '#d4d4d8',
  },
  tower: {
    done: { fill: '#1e3a5f', stroke: '#60a5fa', top: '#93c5fd' },
    active: { fill: '#451a03', stroke: '#f59e0b', top: '#fbbf24' },
    homeDone: { fill: '#064e3b', stroke: '#10b981', top: '#34d399' },
    homePending: { fill: '#134e4a', stroke: '#2dd4bf', top: '#5eead4' },
    pendingLine: 'rgba(56, 189, 248, 0.55)',
    pendingTop: 'rgba(14, 116, 144, 0.14)',
    pendingSide: 'rgba(15, 23, 42, 0.22)',
    homeLine: '#2dd4bf',
    homeTop: 'rgba(20, 184, 166, 0.35)',
    homeSide: 'rgba(15, 118, 110, 0.30)',
    plinth: '#334155',
    plinthEdge: 'rgba(148,163,184,0.45)',
    plinthPending: 'rgba(30, 41, 59, 0.45)',
    plinthPendingEdge: 'rgba(56,189,248,0.45)',
    floorDone: '#e2e8f0',
    floorActive: '#fbbf24',
    floorPending: '#64748b',
    noteDone: '#60a5fa',
    noteActive: '#f59e0b',
    notePending: '#475569',
  },
}

const light: ScenePalette = {
  groundShadow: 'rgba(15,23,42,0.25)',
  shadowEnd: 'rgba(15,23,42,0)',
  contactShadow: 'rgba(15,23,42,0.28)',
  ring: '#18181b',
  focusRing: '#0369a1',
  floorLabel: '#3f3f46',
  floorNote: '#5f5f69',
  building: {
    shadow: 'rgba(15,23,42,0.28)',
    plinth: ['#94a3b8', '#64748b'],
    plinthEdge: 'rgba(51,65,85,0.35)',
    topAlpha: ['ff', 'ee'],
    shadeLeft: '#1e293bcc',
    shadeRight: '#1e293be6',
    label: '#ffffff',
    labelSoft: '#ffffffee',
    labelGlow: 'rgba(0,0,0,0.6)',
    markerEdge: '#ffffff',
  },
  parking: {
    slabFront: '#94a3b8',
    slabSide: '#7b8aa0',
    deck: ['#cbd5e1', '#d8dfe8'],
    deckEdge: 'rgba(71,85,105,0.45)',
    lane: '#b6c2d1',
    laneLine: 'rgba(161,98,7,0.75)',
    bayLine: 'rgba(255,255,255,0.95)',
    freeBay: 'rgba(34,197,94,0.38)',
    freeBayHover: '22,163,74',
    glass: ['#1e293b', '#334155'],
    pillar: ['#a3b0c2', '#7b8aa0'],
    levelLabel: '#27272a',
  },
  tower: {
    done: { fill: '#1d4ed8', stroke: '#1e40af', top: '#2563eb' },
    active: { fill: '#b45309', stroke: '#92400e', top: '#d97706' },
    homeDone: { fill: '#047857', stroke: '#065f46', top: '#047857' },
    homePending: { fill: '#0f766e', stroke: '#115e59', top: '#0f766e' },
    pendingLine: 'rgba(2, 132, 199, 0.6)',
    pendingTop: 'rgba(14, 165, 233, 0.12)',
    pendingSide: 'rgba(14, 116, 144, 0.10)',
    homeLine: '#0f766e',
    homeTop: 'rgba(15, 118, 110, 0.88)',
    homeSide: 'rgba(15, 118, 110, 0.45)',
    plinth: '#94a3b8',
    plinthEdge: 'rgba(51,65,85,0.45)',
    plinthPending: 'rgba(148,163,184,0.35)',
    plinthPendingEdge: 'rgba(2,132,199,0.6)',
    floorDone: '#27272a',
    floorActive: '#92400e',
    floorPending: '#5f5f69',
    noteDone: '#1d4ed8',
    noteActive: '#92400e',
    notePending: '#5f5f69',
  },
}

const PALETTES: Record<Theme, ScenePalette> = { dark, light }
export const scenePalette = (theme: Theme): ScenePalette => PALETTES[theme]
