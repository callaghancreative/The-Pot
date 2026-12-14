// Web versions of the native app's building blocks (mobile/src/components/ui.js
// and controls.js), so both apps share one look: same tokens, same controls,
// same layout. Styles live in src/ui.css.
import { useCallback, useEffect, useId, useRef, useState } from 'react'

export function Logo({ size = 'small' }) {
  return (
    <img
      src="/brand/the-pot-logo.png"
      alt="THE POT"
      className={size === 'large' ? 'n-logo n-logo--large' : 'n-logo'}
    />
  )
}

// One screen: optional back bar, scrolling content, a toast and a footer that
// stays pinned to the bottom (the primary action lives there, within thumb reach).
export function Screen({
  children,
  back = true,
  onBack,
  backLabel = 'Back',
  logo = 'small',
  footer,
  toast,
  className = ''
}) {
  return (
    <main className={`app-shell n-screen ${footer ? 'n-screen--footer' : ''} ${className}`}>
      {back && onBack ? (
        <div className="n-backbar">
          <button type="button" className="n-back" onClick={onBack} aria-label={backLabel}>
            <span className="n-back-chevron" aria-hidden="true">‹</span>
            <span>{backLabel}</span>
          </button>
        </div>
      ) : null}
      <div className="n-content">
        {logo ? <Logo size={logo} /> : null}
        {children}
      </div>
      {toast ? (
        <div className="n-toast-wrap" role="status" aria-live="polite">
          <div className="n-toast">{toast}</div>
        </div>
      ) : null}
      {footer ? (
        <div className="n-footer">
          <div className="n-footer-inner">{footer}</div>
        </div>
      ) : null}
    </main>
  )
}

// A confirmation that shows for a few seconds (the hole-saved message).
export function useToast() {
  const [message, setMessage] = useState('')
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  const show = useCallback(text => {
    clearTimeout(timer.current)
    setMessage(text)
    timer.current = setTimeout(() => setMessage(''), 3500)
  }, [])
  return [message, show]
}

export function Eyebrow({ children, className = '' }) {
  return <p className={`n-eyebrow ${className}`}>{children}</p>
}

export function Heading({ children, size = 'lg', as: Tag = 'h1', className = '' }) {
  return <Tag className={`n-heading n-heading--${size} ${className}`}>{children}</Tag>
}

export function Body({ children, muted, small, className = '' }) {
  return (
    <p className={`n-body ${muted ? 'n-muted' : ''} ${small ? 'n-small' : ''} ${className}`}>
      {children}
    </p>
  )
}

export function Button({
  title,
  children,
  onClick,
  variant = 'primary',
  disabled,
  loading,
  loadingTitle,
  className = '',
  type = 'button',
  ...rest
}) {
  return (
    <button
      type={type}
      className={`n-button n-button--${variant} ${className}`}
      onClick={onClick}
      disabled={disabled || loading}
      aria-busy={loading ? 'true' : undefined}
      {...rest}
    >
      {loading ? loadingTitle || 'Saving…' : title ?? children}
    </button>
  )
}

export function Card({ children, className = '', ...rest }) {
  return (
    <div className={`n-card ${className}`} {...rest}>
      {children}
    </div>
  )
}

export function SectionTitle({ title, detail, as: Tag = 'h2' }) {
  return (
    <div className="n-section-title">
      <Tag>{title}</Tag>
      {detail ? <span>{detail}</span> : null}
    </div>
  )
}

// One label/value line in a scoreboard.
export function Row({ label, note, value, highlight, rank, valueClassName = '', children }) {
  return (
    <div className="n-row">
      {rank != null ? <span className="n-row-rank">{rank}</span> : null}
      <div className="n-row-label">
        <strong>{label}</strong>
        {note ? <span>{note}</span> : null}
        {children}
      </div>
      {value != null ? (
        <span className={`n-row-value ${highlight ? 'is-highlight' : ''} ${valueClassName}`}>{value}</span>
      ) : null}
    </div>
  )
}

export function Field({ label, invalid, className = '', inputClassName = '', ...props }) {
  const id = useId()
  return (
    <div className={`n-field ${className}`}>
      {label ? (
        <label className="n-field-label" htmlFor={props.id || id}>
          {label}
        </label>
      ) : null}
      <input
        id={props.id || id}
        className={`n-input ${invalid ? 'is-invalid' : ''} ${inputClassName}`}
        aria-invalid={invalid ? 'true' : undefined}
        {...props}
      />
    </div>
  )
}

export function ErrorText({ children }) {
  if (!children) return null
  return (
    <p className="n-error" role="alert">
      {children}
    </p>
  )
}

// A row of mutually exclusive choices.
export function Segmented({ options, value, onChange, label, vertical, className = '' }) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`n-segmented ${vertical ? 'n-segmented--vertical' : ''} ${className}`}
    >
      {options.map(option => {
        const selected = option.value === value
        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={option.a11y}
            disabled={option.disabled}
            className={`n-segment ${selected ? 'is-active' : ''}`}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

// −/+ number control.
export function Stepper({
  label,
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  format = v => String(v),
  large,
  hideLabel
}) {
  const numeric = Number(value) || 0
  const set = next => {
    const rounded = Math.round(next * 100) / 100
    const clamped = Math.min(max, Math.max(min, rounded))
    if (clamped !== numeric) onChange(clamped)
  }
  return (
    <div className={`n-stepper-row ${large ? 'n-stepper-row--large' : ''}`}>
      {label && !hideLabel ? <span className="n-stepper-label">{label}</span> : null}
      <div className="n-stepper" role="group" aria-label={label}>
        <button
          type="button"
          className="n-step"
          onClick={() => set(numeric - step)}
          disabled={numeric <= min}
          aria-label={`Decrease ${label || ''}`.trim()}
        >
          −
        </button>
        <span className="n-stepper-value" aria-live="polite">
          {format(numeric)}
        </span>
        <button
          type="button"
          className="n-step"
          onClick={() => set(numeric + step)}
          disabled={numeric >= max}
          aria-label={`Increase ${label || ''}`.trim()}
        >
          +
        </button>
      </div>
    </div>
  )
}

export function Toggle({ label, detail, value, onChange, disabled }) {
  return (
    <label className={`n-toggle ${disabled ? 'is-disabled' : ''}`}>
      <span className="n-toggle-text">
        <span className="n-toggle-label">{label}</span>
        {detail ? <span className="n-toggle-detail">{detail}</span> : null}
      </span>
      <input
        type="checkbox"
        role="switch"
        className="n-switch"
        checked={Boolean(value)}
        disabled={disabled}
        aria-checked={Boolean(value)}
        onChange={event => onChange(event.target.checked)}
      />
    </label>
  )
}

export function Pill({ children, selected, onClick, className = '', ...rest }) {
  if (!onClick) return <span className={`n-pill ${className}`}>{children}</span>
  return (
    <button
      type="button"
      aria-pressed={Boolean(selected)}
      className={`n-pill n-pill--button ${selected ? 'is-active' : ''} ${className}`}
      onClick={onClick}
      {...rest}
    >
      {children}
    </button>
  )
}

// A list row that opens another screen (profile menu).
export function NavRow({ title, detail, onClick }) {
  return (
    <button type="button" className="n-navrow" onClick={onClick}>
      <span className="n-navrow-text">
        <strong>{title}</strong>
        {detail ? <span>{detail}</span> : null}
      </span>
      <span className="n-navrow-chevron" aria-hidden="true">
        ›
      </span>
    </button>
  )
}

// Slide-up sheet with a title and Done (standings during a round).
export function Sheet({ open, title, onClose, children }) {
  useEffect(() => {
    if (!open) return undefined
    const onKey = event => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previous
    }
  }, [open, onClose])

  if (!open) return null
  return (
    <div className="n-sheet-backdrop" onClick={onClose}>
      <div
        className="n-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={event => event.stopPropagation()}
      >
        <div className="n-sheet-header">
          <h2>{title}</h2>
          <button type="button" className="n-sheet-done" onClick={onClose}>
            Done
          </button>
        </div>
        <div className="n-sheet-body">{children}</div>
      </div>
    </div>
  )
}

export function money(value) {
  return `$${(Number(value) || 0).toFixed(2)}`
}
