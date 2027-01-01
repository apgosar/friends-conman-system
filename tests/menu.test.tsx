// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ActionMenu, MenuItem, MenuLink, Modal } from '@/components/ui'

// "Manage Sale" on a sale's page: the options stay out of the way until asked for, and an option can open a dialog

/** An option with a dialog of its own, like Cancel Sale */
function CancelOption() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <MenuItem icon={null} onClick={() => setOpen(true)}>Cancel Sale</MenuItem>
      {open && <Modal title="Cancel the sale" onClose={() => setOpen(false)}><input aria-label="Note" /></Modal>}
    </>
  )
}

const onDelete = vi.fn()
const trigger = () => screen.getByRole('button', { name: 'Manage Sale' })
const option = (name: string) => screen.getByRole('menuitem', { name })
const isOpen = () => screen.queryByRole('menu') !== null // hidden ones are not found
const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key })

beforeEach(() => {
  onDelete.mockClear()
  render(
    <>
      <ActionMenu label="Manage Sale">
        <MenuLink href="/sales/1/edit" icon={null}>Edit Sale</MenuLink>
        <CancelOption />
        <MenuItem icon={null} danger onClick={onDelete}>Delete Sale</MenuItem>
      </ActionMenu>
      <button type="button">Elsewhere</button>
    </>,
  )
})
afterEach(cleanup)

describe('ActionMenu', () => {
  it('shows its options only once it is opened, and hides them again', () => {
    expect(isOpen()).toBe(false)
    expect(trigger().getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(trigger())
    expect(isOpen()).toBe(true)
    expect(trigger().getAttribute('aria-expanded')).toBe('true')
    expect(option('Edit Sale').getAttribute('href')).toBe('/sales/1/edit')
    fireEvent.click(trigger())
    expect(isOpen()).toBe(false)
  })

  it('closes on a click outside, and when the keyboard moves on', () => {
    fireEvent.click(trigger())
    fireEvent.mouseDown(screen.getByText('Elsewhere'))
    expect(isOpen()).toBe(false)
    fireEvent.click(trigger())
    fireEvent.focusIn(screen.getByText('Elsewhere'))
    expect(isOpen()).toBe(false)
  })

  it('moves between the options with the arrow keys, Home and End, round and round', () => {
    fireEvent.click(trigger())
    const seen = ['ArrowDown', 'ArrowDown', 'End', 'ArrowDown', 'ArrowUp', 'Home'].map((key) => { press(key); return document.activeElement?.textContent })
    expect(seen).toEqual(['Edit Sale', 'Cancel Sale', 'Delete Sale', 'Edit Sale', 'Delete Sale', 'Edit Sale'])
  })

  it('Escape closes it and goes back to the button', () => {
    fireEvent.click(trigger())
    press('ArrowDown')
    press('Escape')
    expect(isOpen()).toBe(false)
    expect(document.activeElement).toBe(trigger())
  })

  it('runs the chosen option once and closes', () => {
    fireEvent.click(trigger())
    fireEvent.click(option('Delete Sale'))
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(isOpen()).toBe(false)
  })

  it('leaves the dialog of an option open, with the keyboard to itself, and returns to the button after it', () => {
    fireEvent.click(trigger())
    fireEvent.click(option('Cancel Sale'))
    expect(isOpen()).toBe(false)
    const note = screen.getByLabelText('Note')
    expect(document.activeElement).toBe(note)
    expect(fireEvent.keyDown(note, { key: 'ArrowDown' })).toBe(true) // true: nobody took the key
    expect(document.activeElement).toBe(note)
    press('Escape')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger())
  })
})
