import { Check } from 'lucide-react'
import { cn } from './cn'

/**
 * Numbered progress: the steps of a form, or where a booking has got to. `step` is 1-based.
 * More than three steps do not fit side by side on a phone, so they stack into a list there (`stepper-long`).
 */
export function StepBar({ step, steps }: { step: number; steps: string[] }) {
  return (
    <ol className={cn('stepper', steps.length > 3 && 'stepper-long')} aria-label="Progress">
      {steps.map((label, i) => {
        const num = i + 1
        return (
          <li key={label} className={cn('stepper-item', step === num && 'is-active', step > num && 'is-done')} aria-current={step === num ? 'step' : undefined}>
            <div className="stepper-node">
              <span className="stepper-dot">{step > num ? <Check aria-label="Done" /> : num}</span>
              <span className="stepper-label">{label}</span>
            </div>
            {i < steps.length - 1 && <span className="stepper-line" />}
          </li>
        )
      })}
    </ol>
  )
}
