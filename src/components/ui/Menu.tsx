'use client'

import { ChevronDown } from 'lucide-react'
import Link from 'next/link'
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Button } from './Button'
import { cn } from './cn'

/** Closes the menu an option sits in. */
const CloseMenu = createContext<() => void>(() => {})

/**
 * How every dropdown menu behaves: it closes on a click outside, on Escape and when an option is chosen, and the arrow keys, Home
 * and End move between its options. `box` goes on the element around the trigger and the MenuPanel, `trigger` on the button.
 */
export function useMenu() {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  // Focus goes back to the button before the option runs, so a dialog it opens returns the focus there when it closes
  const close = useCallback(() => { setOpen(false); trigger.current?.focus() }, [])

  useEffect(() => {
    if (!open) return // nothing is listened for while closed: a dialog opened from an option has the keyboard to itself
    const onLeave = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return close()
      const options = [...(box.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])]
      const at = options.indexOf(document.activeElement as HTMLElement)
      const next = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key]
      if (next === undefined) return
      e.preventDefault()
      options.at(next % options.length)?.focus()
    }
    document.addEventListener('mousedown', onLeave)
    document.addEventListener('focusin', onLeave)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onLeave)
      document.removeEventListener('focusin', onLeave)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, close])

  return { open, setOpen, close, box, trigger }
}

/** The box with the options. They stay mounted while it is closed, so an option can keep a dialog of its own open. */
export function MenuPanel({ open, close, labelledBy, className, children }: { open: boolean; close: () => void; labelledBy: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn('menu-panel', className)} role="menu" aria-labelledby={labelledBy} hidden={!open}>
      <CloseMenu.Provider value={close}>{children}</CloseMenu.Provider>
    </div>
  )
}

const itemClass = (danger?: boolean) => cn('menu-item', danger && 'menu-item-danger')

interface MenuItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: ReactNode
  /** Cannot be undone: red, under a line. Put it last. */
  danger?: boolean
  /** Shows a spinner and blocks clicks while something is happening. */
  loading?: boolean
}

/** An option that does something. */
export function MenuItem({ icon, danger, loading = false, onClick, children, ...rest }: MenuItemProps) {
  const close = useContext(CloseMenu)
  return (
    <button type="button" role="menuitem" className={itemClass(danger)} disabled={loading} aria-busy={loading || undefined} onClick={(e) => { close(); onClick?.(e) }} {...rest}>
      <span className="menu-item-icon" aria-hidden="true">{loading ? <span className="spinner" /> : icon}</span>{children}
    </button>
  )
}

/** An option that goes to another page. */
export function MenuLink({ href, icon, children }: { href: string; icon: ReactNode; children: ReactNode }) {
  const close = useContext(CloseMenu)
  return (
    <Link href={href} role="menuitem" className={itemClass()} onClick={close}>
      <span className="menu-item-icon" aria-hidden="true">{icon}</span>{children}
    </Link>
  )
}

/**
 * A button that opens a list of actions: the occasional and the risky ones of a page ("Manage Sale"), so the everyday buttons
 * stand out. Its children are MenuLink, MenuItem, or a component that renders one with its dialog. Show it only when it has an option.
 */
export function ActionMenu({ label, children }: { label: string; children: ReactNode }) {
  const { open, setOpen, close, box, trigger } = useMenu()
  const [fromLeft, setFromLeft] = useState(false)
  const id = useId()

  const toggle = () => {
    // Open towards the side with room: on a phone the button may have wrapped to the left edge
    const at = box.current?.getBoundingClientRect()
    if (at) setFromLeft(at.left + at.width / 2 < window.innerWidth / 2)
    setOpen(!open)
  }

  return (
    <div className="menu" ref={box}>
      <Button ref={trigger} id={id} onClick={toggle} aria-haspopup="menu" aria-expanded={open}>{label} <ChevronDown /></Button>
      <MenuPanel open={open} close={close} labelledBy={id} className={fromLeft ? 'menu-panel-left' : undefined}>{children}</MenuPanel>
    </div>
  )
}
