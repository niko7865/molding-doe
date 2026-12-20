import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { downloadBlob } from '../export/download'
import { demoStudy } from './demo'
import { parseStudy, serializeStudy, studyFileName } from './file'
import { mergeStudies, resolveConflict, type Conflict } from './merge'
import { createStudy, type Study } from './schema'
import { openStudyStore, type StudySummary } from './storage'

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

function downloadStudy(study: Study) {
  downloadBlob(serializeStudy(study), 'application/json', studyFileName(study))
}

export interface MergeReport {
  fileName: string
  filled: number
  conflicts: Conflict[]
}

/**
 * The study being worked on, its auto-saved working copy, and the file actions around it.
 * Every edit goes through `update`, which stamps updatedAt and schedules an auto-save.
 */
export function useWorkspace() {
  const { store, persistent } = useMemo(() => openStudyStore(), [])
  const [study, setStudy] = useState<Study | null>(null)
  const [saved, setSaved] = useState<Study | null>(null)
  const [saveFailure, setSaveFailure] = useState<{ study: Study; message: string } | null>(null)
  const [recent, setRecent] = useState<StudySummary[]>([])
  const [error, setError] = useState<string | null>(null)
  const [mergeReport, setMergeReport] = useState<MergeReport | null>(null)
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingStudy = useRef<Study | null>(null)
  const didInteract = useRef(false)

  const refreshRecent = useCallback(() => {
    store.list().then(setRecent, () => setRecent([]))
  }, [store])

  useEffect(refreshRecent, [refreshRecent])

  const flush = useCallback(() => {
    if (pending.current) {
      clearTimeout(pending.current)
      pending.current = null
    }
    const s = pendingStudy.current
    if (s) {
      pendingStudy.current = null
      store.save(s).then(
        () => {
          setSaved(s)
          setSaveFailure((failure) => failure?.study.id === s.id ? null : failure)
          refreshRecent()
        },
        (e) => setSaveFailure({ study: s, message: String(e) }),
      )
    }
  }, [store, refreshRecent])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('pagehide', flush)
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
          setStudy(s)
          setSaved(s)
        } else clearLastStudyId()
      },
      () => {
        if (!cancelled) clearLastStudyId()
      },
    )
    return () => {
      cancelled = true
    }
  }, [store, persistent])

  const persist = useCallback(
    (s: Study) => {
      pendingStudy.current = s
      if (pending.current) clearTimeout(pending.current)
      pending.current = setTimeout(flush, AUTOSAVE_DELAY_MS)
    },
    [flush],
  )

  // Schedule only committed edits. React can replay state updaters in development.
  useEffect(() => {
    if (study && didInteract.current) persist(study)
  }, [study, persist])

  const open = useCallback(
    (s: Study) => {
      didInteract.current = true
      flush()
      setLastStudyId(s.id)
      setStudy(s)
      setMergeReport(null)
      setError(null)
    },
    [flush],
  )

  const update = useCallback((change: (s: Study) => Study) => {
    didInteract.current = true
    setStudy((prev) => prev ? { ...change(prev), updatedAt: new Date().toISOString() } : null)
  }, [])

  const create = useCallback((name: string) => open(createStudy(name)), [open])
  const openDemo = useCallback(() => open(demoStudy()), [open])

  const openRecent = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        const s = await store.load(id)
        if (s) {
          open(s)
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
        open(parseStudy(await file.text()))
        return true
      } catch (e) {
        setError(`${file.name}: ${e instanceof Error ? e.message : String(e)}`)
        return false
      }
    },
    [open],
  )

  const mergeFile = useCallback(
    async (file: File) => {
      if (!study) return
      try {
        const { merged, conflicts, filled } = mergeStudies(study, parseStudy(await file.text()))
        update(() => merged)
        setMergeReport({ fileName: file.name, conflicts, filled })
        setError(null)
      } catch (e) {
        setError(`${file.name}: ${e instanceof Error ? e.message : String(e)}`)
      }
    },
    [study, update],
  )

  const resolve = useCallback(
    (conflict: Conflict, pick: 'mine' | 'theirs') => {
      update((s) => resolveConflict(s, conflict, pick))
      setMergeReport((r) => r && { ...r, conflicts: r.conflicts.filter((c) => c !== conflict) })
    },
    [update],
  )

  const saveFile = useCallback(() => {
    if (study) downloadStudy(study)
  }, [study])

  const close = useCallback(() => {
    didInteract.current = true
    flush()
    clearLastStudyId()
    setStudy(null)
    setMergeReport(null)
    refreshRecent()
  }, [flush, refreshRecent])

  const removeRecent = useCallback(
    async (id: string) => {
      if (pendingStudy.current?.id === id) {
        if (pending.current) clearTimeout(pending.current)
        pending.current = null
        pendingStudy.current = null
      }
      if (getLastStudyId() === id) clearLastStudyId()
      await store.remove(id)
      refreshRecent()
    },
    [store, refreshRecent],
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
    mergeReport,
    dismissError: () => setError(null),
    dismissMergeReport: () => setMergeReport(null),
    create,
    openDemo,
    openRecent,
    openFile,
    mergeFile,
    resolve,
    saveFile,
    update,
    close,
    removeRecent,
  }
}

export type Workspace = ReturnType<typeof useWorkspace>
