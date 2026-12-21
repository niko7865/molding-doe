import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { downloadBlob } from '../export/download'
import { demoStudy } from './demo'
import { parseStudy, serializeStudy, studyFileName } from './file'
import { changeReason, CHECKPOINT_INTERVAL, readRevision, snapshot, type Revision } from './history'
import { createStudy, newId, type Study } from './schema'
import { openAppStores, type StudySummary } from './storage'
import { useLibrary } from './useLibrary'

const AUTOSAVE_DELAY_MS = 400
const LAST_STUDY_KEY = 'molding-doe:last-study'

function getLastStudyId(): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(LAST_STUDY_KEY) : null
  } catch {
    return null
  }
}

function setLastStudyId(id: string) {
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(LAST_STUDY_KEY, id)
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

function clearLastStudyId() {
  try {
    if (typeof window !== 'undefined') window.localStorage.removeItem(LAST_STUDY_KEY)
  } catch {
    // Ignore private-mode restrictions.
  }
}

export function downloadStudy(study: Study, kind: 'press' | 'results' | 'backup' | 'study' = study.handoff ? 'results' : 'study') {
  const suffix = kind === 'study' ? '' : ` - ${kind}`
  const name = studyFileName({ ...study, name: (study.name.trim() || 'study') + suffix })
  downloadBlob(serializeStudy(study), 'application/json', name)
}

/**
 * The study being worked on, its auto-saved working copy, and the file actions around it.
 * Every edit goes through `update`, which stamps updatedAt and schedules an auto-save.
 */
export function useWorkspace() {
  const { studyStore: store, libraryStore, persistent } = useMemo(() => openAppStores(), [])
  const library = useLibrary(libraryStore, persistent)
  const [study, setStudy] = useState<Study | null>(null)
  const [saved, setSaved] = useState<Study | null>(null)
  const [saveFailure, setSaveFailure] = useState<{ study: Study; message: string } | null>(null)
  const [recent, setRecent] = useState<StudySummary[]>([])
  const [error, setError] = useState<string | null>(null)
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingStudy = useRef<Study | null>(null)
  const didInteract = useRef(false)
  // Keep the exact last edit available even for multiple changes in one render.
  const current = useRef<Study | null>(null)
  const lastCheckpoint = useRef<number | null>(null)
  const mounted = useRef(true)

  const refreshRecent = useCallback(() => {
    store.list().then(
      (items) => { if (mounted.current) setRecent(items) },
      () => { if (mounted.current) setRecent([]) },
    )
  }, [store])

  useEffect(() => {
    mounted.current = true
    refreshRecent()
    return () => {
      mounted.current = false
    }
  }, [refreshRecent])

  const save = useCallback(async (s: Study, point?: Revision | 'import') => {
    await store.save(s, point)
    if (!mounted.current) return
    if (current.current === s) setSaved(s)
    setSaveFailure((failure) => failure?.study.id === s.id ? null : failure)
    refreshRecent()
  }, [store, refreshRecent])

  const clearPending = useCallback(() => {
    if (pending.current) clearTimeout(pending.current)
    pending.current = null
    pendingStudy.current = null
  }, [])

  const flush = useCallback((point?: Revision | 'import') => {
    const s = pendingStudy.current
    clearPending()
    if (s) {
      save(s, point).catch((e) => {
        if (mounted.current) setSaveFailure({ study: s, message: String(e) })
        if (current.current?.id === s.id) lastCheckpoint.current = null
      })
    }
  }, [save, clearPending])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    const onLeave = () => flush()
    window.addEventListener('pagehide', onLeave)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('pagehide', onLeave)
      document.removeEventListener('visibilitychange', onHide)
      flush()
    }
  }, [flush])

  useEffect(() => {
    if (!persistent) return
    const lastId = getLastStudyId()
    if (!lastId) return
    let cancelled = false
    store.load(lastId).then(
      (s) => {
        if (cancelled || didInteract.current) return
        if (s) {
          current.current = s
          setStudy(s)
          setSaved(s)
        } else clearLastStudyId()
      },
      (e) => {
        if (!cancelled && !didInteract.current) setError(String(e))
      },
    )
    return () => {
      cancelled = true
    }
  }, [store, persistent])

  const persist = useCallback((s: Study, point?: Revision | 'import') => {
    pendingStudy.current = s
    if (pending.current) clearTimeout(pending.current)
    if (point) flush(point)
    else pending.current = setTimeout(flush, AUTOSAVE_DELAY_MS)
  }, [flush])

  const open = useCallback((s: Study, source: 'new' | 'import' | 'recent' = 'new') => {
    didInteract.current = true
    flush()
    setLastStudyId(s.id)
    lastCheckpoint.current = null
    current.current = s
    setStudy(s)
    setError(null)
    if (source === 'recent') setSaved(s)
    else persist(s, source === 'import' ? 'import' : undefined)
  }, [flush, persist])

  const update = useCallback((change: (s: Study) => Study, reason?: string) => {
    const before = current.current
    if (!before) return
    didInteract.current = true
    const next = { ...change(before), updatedAt: new Date().toISOString() }
    const last = lastCheckpoint.current
    const label = reason ?? changeReason(before, next) ?? (last === null ? 'Before edits'
      : Date.now() - last >= CHECKPOINT_INTERVAL ? 'Automatic checkpoint' : undefined)
    if (label) lastCheckpoint.current = Date.now()
    current.current = next
    setStudy(next)
    persist(next, label ? snapshot(before, label) : undefined)
  }, [persist])

  const history = useCallback(async (id: string) => {
    flush()
    return store.history(id)
  }, [flush, store])

  // The modal blocks edits while saving. Do not publish a restored version
  // until both it and the previous working copy are safely committed.
  const checkpoint = useCallback(async (expected: Study, label: string, restore?: Revision) => {
    if (current.current !== expected) throw new Error('The working copy changed. Reopen revision history.')
    const next = restore ? { ...readRevision(expected.id, restore), updatedAt: new Date().toISOString() } : expected
    flush()
    await save(next, snapshot(expected, restore ? 'Before restore' : label.trim() || 'Manual checkpoint', !restore))
    lastCheckpoint.current = Date.now()
    if (restore && current.current === expected) {
      current.current = next
      setStudy(next)
    }
  }, [flush, save])

  const create = useCallback((name: string) => open(createStudy(name)), [open])
  const openDemo = useCallback(() => open(demoStudy()), [open])

  const openRecent = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        const s = await store.load(id)
        if (s) {
          open(s, 'recent')
          return true
        }
        setError('That study is no longer in this browser.')
        return false
      } catch (e) {
        setError(String(e instanceof Error ? e.message : e))
        return false
      }
    },
    [store, open],
  )

  const openFile = useCallback(
    async (file: File) => {
      try {
        const incoming = parseStudy(await file.text())
        // Reopening the issued file must not replace this browser's in-progress copy.
        open(incoming.handoff ? { ...incoming, id: newId() } : incoming, 'import')
        return true
      } catch (e) {
        setError(`${file.name}: ${e instanceof Error ? e.message : String(e)}`)
        return false
      }
    },
    [open],
  )

  const saveFile = useCallback(() => {
    if (study) downloadStudy(study)
  }, [study])

  const close = useCallback(() => {
    didInteract.current = true
    flush()
    clearLastStudyId()
    current.current = null
    setStudy(null)
    refreshRecent()
  }, [flush, refreshRecent])

  const removeRecent = useCallback(
    async (id: string) => {
      if (pendingStudy.current?.id === id) clearPending()
      if (getLastStudyId() === id) clearLastStudyId()
      await store.remove(id)
      refreshRecent()
    },
    [store, refreshRecent, clearPending],
  )

  return {
    study,
    recent,
    persistent,
    saved: persistent && study !== null && saved === study,
    saveFailure,
    saveBackup: () => {
      if (saveFailure && saveFailure.study.id !== study?.id) downloadStudy(saveFailure.study)
      else saveFile()
    },
    error,
    dismissError: () => setError(null),
    create,
    openDemo,
    openRecent,
    openFile,
    saveFile,
    history,
    checkpoint,
    update,
    close,
    removeRecent,
    library,
  }
}

export type Workspace = ReturnType<typeof useWorkspace>
