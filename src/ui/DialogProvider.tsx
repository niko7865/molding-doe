import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { DialogContext, type ConfirmOptions, type DialogApi, type PromptOptions } from './dialogContext'

type PendingRequest =
  | ({ kind: 'confirm'; resolve: (ok: boolean) => void } & ConfirmOptions)
  | ({ kind: 'prompt'; resolve: (value: string | null) => void } & PromptOptions)

/** Provides accessible native modal dialogs (`<dialog>`) for confirmations and short text prompts. */
export function DialogProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<PendingRequest | null>(null)
  const [value, setValue] = useState('')
  const activeRef = useRef<PendingRequest | null>(null)
  const valueRef = useRef('')
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  const start = useCallback((req: PendingRequest) => {
    // If another dialog was somehow open, dismiss it safely before opening the next.
    const prev = activeRef.current
    if (prev) {
      if (prev.kind === 'confirm') prev.resolve(false)
      else prev.resolve(null)
    }
    const init = req.kind === 'prompt' ? (req.initialValue ?? '') : ''
    activeRef.current = req
    valueRef.current = init
    setValue(init)
    setActive(req)
  }, [])

  useEffect(() => {
    const el = dialogRef.current
    if (active && el && !el.open) {
      el.returnValue = ''
      el.showModal()
    }
  }, [active])

  const handleClose = () => {
    const el = dialogRef.current
    const rv = el?.returnValue ?? ''
    if (el) el.returnValue = ''
    const cur = activeRef.current
    if (!cur) return
    activeRef.current = null
    setActive(null)
    if (cur.kind === 'confirm') cur.resolve(rv === 'confirm')
    else cur.resolve(rv === 'confirm' ? valueRef.current : null)
  }

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
    const rv = submitter?.value ?? 'confirm'
    const el = dialogRef.current
    if (el && el.open) {
      e.preventDefault()
      el.close(rv)
    }
  }

  const api = useMemo<DialogApi>(
    () => ({
      confirm: (opts) => new Promise<boolean>((resolve) => start({ kind: 'confirm', resolve, ...opts })),
      prompt: (opts) => new Promise<string | null>((resolve) => start({ kind: 'prompt', resolve, ...opts })),
    }),
    [start],
  )

  return (
    <DialogContext.Provider value={api}>
      {children}
      {/* Native <dialog> modal already provides dialog semantics, top-layer containment, and Esc dismissal. */}
      <dialog ref={dialogRef} className="modal" aria-labelledby={titleId} onClose={handleClose}>
        {active && (
          <>
            <h1 id={titleId}>{active.title}</h1>
            {active.message && <p>{active.message}</p>}
            <form method="dialog" onSubmit={handleSubmit}>
              {active.kind === 'prompt' && (
                <label className="field">
                  <span>{active.label}</span>
                  <input
                    autoFocus
                    value={value}
                    placeholder={active.placeholder}
                    onChange={(e) => {
                      valueRef.current = e.target.value
                      setValue(e.target.value)
                    }}
                  />
                </label>
              )}
              <div className="row dialog-actions">
                <button
                  type="submit"
                  value="cancel"
                  className="btn"
                  autoFocus={active.kind === 'confirm' && !!active.danger}
                >
                  {active.cancelLabel ?? 'Cancel'}
                </button>
                <button
                  type="submit"
                  value="confirm"
                  className={active.danger ? 'btn danger' : 'btn primary'}
                  autoFocus={active.kind === 'confirm' && !active.danger}
                >
                  {active.confirmLabel ?? 'Continue'}
                </button>
              </div>
            </form>
          </>
        )}
      </dialog>
    </DialogContext.Provider>
  )
}
