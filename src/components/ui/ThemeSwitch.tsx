'use client'

import { Monitor, Moon, Sun } from 'lucide-react'
import { setThemeChoice, useThemeChoice } from '@/lib/client/theme'
import { cn } from './cn'

const CHOICES = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'Same as device', icon: Monitor },
] as const

/** Light, Dark or Same as device, remembered in this browser. `inMenu` when it sits inside a role="menu". */
export function ThemeSwitch({ inMenu = false }: { inMenu?: boolean }) {
  const choice = useThemeChoice()
  return (
    <div className="theme-switch" role="group" aria-label="Appearance">
      {CHOICES.map(({ value, label, icon: Icon }) => {
        const on = choice === value
        return (
          <button
            key={value}
            type="button"
            className={cn('theme-switch-btn', on && 'is-active')}
            aria-label={label}
            title={label}
            {...(inMenu ? { role: 'menuitemradio', 'aria-checked': on } : { 'aria-pressed': on })}
            onClick={() => setThemeChoice(value)}
          >
            <Icon aria-hidden="true" />
          </button>
        )
      })}
    </div>
  )
}
