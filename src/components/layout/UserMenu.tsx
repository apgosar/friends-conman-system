'use client'

import { ChevronDown, CircleUserRound, Info, LogOut } from 'lucide-react'
import { useState } from 'react'
import { signOut, useSession } from 'next-auth/react'
import { ROLE_LABELS, normalizeRole } from '@/lib/roles'
import { APP_VERSION, BUILD_SHA, BUILD_TIME } from '@/lib/version'
import { formatDateTimeLong } from '@/lib/format'
import { Button, MenuItem, MenuLink, MenuPanel, Modal, ThemeSwitch, useMenu } from '@/components/ui'

/** The signed-in person's menu in the top bar: My Account, About (version) and Log Out. */
export default function UserMenu() {
  const { data: session } = useSession()
  const { open, setOpen, close, box, trigger } = useMenu()
  const [about, setAbout] = useState(false)

  if (!session?.user) return null
  const role = normalizeRole(session.user.role)
  const builtAt = BUILD_TIME && !isNaN(new Date(BUILD_TIME).getTime()) ? formatDateTimeLong(new Date(BUILD_TIME)) : BUILD_TIME

  return (
    <div className="menu" ref={box}>
      <button ref={trigger} type="button" className="user-menu-trigger" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} id="user-menu-btn">
        <span className="topnav-user-name hide-sm">{session.user.name}</span>
        <span className="avatar" aria-hidden="true">{session.user.name?.[0]?.toUpperCase()}</span>
        <span className="user-menu-caret" aria-hidden="true"><ChevronDown /></span>
      </button>

      <MenuPanel open={open} close={close} labelledBy="user-menu-btn" className="user-menu-panel">
        <div className="user-menu-head">
          <div className="user-menu-name">{session.user.name}</div>
          <div className="user-menu-meta">{ROLE_LABELS[role]}</div>
          <div className="user-menu-meta">{session.user.email}</div>
        </div>
        <MenuLink href="/account" icon={<CircleUserRound />}>My Account</MenuLink>
        <MenuItem icon={<Info />} onClick={() => setAbout(true)}>About</MenuItem>
        <div className="user-menu-theme">
          <span>Appearance</span>
          <ThemeSwitch inMenu />
        </div>
        <MenuItem icon={<LogOut />} id="signout-btn" onClick={() => signOut({ callbackUrl: '/login' })}>Log Out</MenuItem>
      </MenuPanel>

      {about && (
        <Modal title="About Neev CMS" subtitle="Property management" size="sm" onClose={() => setAbout(false)} footer={<Button variant="secondary" onClick={() => setAbout(false)}>Close</Button>}>
          <dl className="about-list">
            <dt>Version</dt><dd>{APP_VERSION}</dd>
            {BUILD_SHA && (<><dt>Build</dt><dd>{BUILD_SHA}</dd></>)}
            {builtAt && (<><dt>Built</dt><dd>{builtAt}</dd></>)}
          </dl>
        </Modal>
      )}
    </div>
  )
}
