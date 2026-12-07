'use client'

import { Eye, EyeOff } from 'lucide-react'
import { forwardRef, useState, type InputHTMLAttributes } from 'react'
import { cn } from './cn'

/**
 * A password box with an eye button that shows or hides what was typed. TextField uses it for every type="password" field,
 * so each password field in the app gets the same toggle.
 */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { invalid?: boolean }>(function PasswordInput(
  { className, invalid, ...rest },
  ref,
) {
  const [shown, setShown] = useState(false)
  return (
    <div className="input-with-action">
      <input
        ref={ref}
        type={shown ? 'text' : 'password'}
        className={cn('form-input', className)}
        aria-invalid={invalid || undefined}
        autoCapitalize="off"
        spellCheck={false}
        {...rest}
      />
      <button
        type="button"
        className="password-toggle"
        aria-label={shown ? 'Hide password' : 'Show password'}
        aria-pressed={shown}
        title={shown ? 'Hide password' : 'Show password'}
        onClick={() => setShown((v) => !v)}
        disabled={rest.disabled}
      >
        {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </button>
    </div>
  )
})
