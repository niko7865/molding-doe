// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IndexedDbStudyStore } from '../study/storage'
import { makeTestStudy } from '../study/testStudy'
import type { Workspace } from '../study/useWorkspace'
import App from '../App'
import { RunPanel } from './RunPanel'

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
})

describe('App UI integration', () => {
  it('groups optional DOE steps and offers setup from an empty section', () => {
    render(<App />)
    expect(screen.getByText(/Run the 7 molding studies/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /DOE \(optional\)/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Start or open a study' }))
    expect(screen.getByLabelText('Study name')).toBeTruthy()
  })

  it('focuses the next study, preserves editing focus and resumes from the compact selector', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore the demo study' }))
    fireEvent.click(screen.getByRole('button', { name: /2\s*Molding studies/ }))
    const field = screen.getByRole('spinbutton', { name: 'Injection speed, row 1 (mm/s)' })
    field.focus()
    fireEvent.change(field, { target: { value: '20' } })
    expect(document.activeElement).toBe(field)
    fireEvent.click(screen.getByRole('button', { name: /Next: Cavity balance/ }))
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Cavity balance' }))
    fireEvent.change(screen.getByLabelText('Active molding study'), { target: { value: 'gateSeal' } })
    fireEvent.change(screen.getByLabelText('Workflow step'), { target: { value: 'study' } })
    fireEvent.change(screen.getByLabelText('Workflow step'), { target: { value: 'guide' } })
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Gate seal' }))
  })

  it('keeps the guide selection separate for each project and leads to qualification without DOE', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore the demo study' }))
    fireEvent.click(screen.getByRole('button', { name: /Cooling time .*Done/ }))
    fireEvent.click(screen.getByRole('button', { name: /1\s*Study/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.change(screen.getByLabelText('Study name'), { target: { value: 'New mold' } })
    fireEvent.click(screen.getByRole('button', { name: 'New study' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continue development' }))
    fireEvent.click(screen.getByRole('button', { name: /Next: Molding studies/ }))
    expect(screen.getByRole('heading', { name: 'Viscosity curve' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Active molding study'), { target: { value: 'screwRecovery' } })
    fireEvent.click(screen.getByRole('button', { name: /Next: Qualification/ }))
    fireEvent.click(screen.getByRole('button', { name: /Next: Report/ }))
    expect(screen.queryByRole('link', { name: 'Analysis' })).toBeNull()
    expect(screen.getByRole('link', { name: /Qualification & sign-off/ })).toBeTruthy()
  })

  it('links suggested settings and a pending DOE run directly from the dashboard', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore the demo study' }))
    expect(screen.getByRole('button', { name: 'View report' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Hold time From Gate seal/ }))
    expect(screen.getByRole('heading', { name: 'Gate seal' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /4\s*Run/ }))
    fireEvent.click(screen.getByRole('button', { name: '2' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reopen run' }))
    fireEvent.click(screen.getByRole('button', { name: 'Dashboard' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continue development' }))
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: /Run 2 of/ }))
  })

  it('moves focus to changed run settings in both directions', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore the demo study' }))
    fireEvent.click(screen.getByRole('button', { name: /4\s*Run/ }))
    fireEvent.click(screen.getByRole('button', { name: '1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next →' }))
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: /Run 2 of/ }))
    fireEvent.click(screen.getByRole('button', { name: '← Previous' }))
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: /Run 1 of/ }))
  })

  it('jumps to blank study readings and keeps the current study and edits on exit', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore the demo study' }))
    fireEvent.click(screen.getByRole('button', { name: /2\s*Molding studies/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Press mode' }))
    expect(screen.queryByRole('navigation', { name: 'Workflow' })).toBeNull()
    const speed = screen.getByLabelText(/Injection speed, row 1 /) as HTMLInputElement
    const time = screen.getByLabelText(/Fill time, row 1 /)
    fireEvent.change(speed, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Go to readings' }))
    expect(document.activeElement).toBe(speed)
    fireEvent.change(speed, { target: { value: '21.5' } })
    fireEvent.keyDown(speed, { key: 'Enter' })
    expect(document.activeElement).toBe(time)
    expect(screen.getByText('Fill time, row 1 (s)')).toBeTruthy()
    fireEvent.keyDown(time, { key: 'Enter', shiftKey: true })
    expect(document.activeElement).toBe(speed)
    fireEvent.click(screen.getByRole('button', { name: 'Exit press mode' }))
    expect(screen.getByRole('navigation', { name: 'Workflow' })).toBeTruthy()
    expect((screen.getByLabelText(/Injection speed, row 1 /) as HTMLInputElement).value).toBe('21.5')
  })

  it('protects finished runs, finds missing measurements and ratings, and retains the shot counter on exit', () => {
    render(<App />)
    const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
    click('Explore the demo study')
    click('Press mode')
    expect((screen.getByLabelText('Notes') as HTMLTextAreaElement).disabled).toBe(true)
    click('Reopen run')
    click('+1 shot')
    const [first, second] = screen.getAllByRole('spinbutton')
    fireEvent.change(second, { target: { value: '' } })
    click('Next blank (1)')
    expect(document.activeElement).toBe(second)
    expect(screen.getByText('Part weight · Shot 1 cavity 2 (g)')).toBeTruthy()
    fireEvent.keyDown(second, { key: 'Enter', shiftKey: true })
    expect(document.activeElement).toBe(first)
    fireEvent.change(second, { target: { value: '38.1' } })
    const selected = screen.getAllByRole('button', { pressed: true })[0]
    fireEvent.click(selected)
    click('Next blank (1)')
    expect(document.activeElement).toBe(selected.parentElement?.firstElementChild)
    fireEvent.click(selected)
    click('Exit press mode')
    expect(screen.getByText(/Shots since setting change/).textContent).toContain('1')
    expect((screen.getAllByRole('spinbutton')[1] as HTMLInputElement).value).toBe('38.1')
  })

  it('links a flagged run from the dashboard, preserves notes and clears the check after correction', async () => {
    render(<App />)
    const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
    click('Explore the demo study')
    click('Press mode')
    click('Reopen run')
    const field = screen.getByRole('spinbutton', { name: 'Shot 1 cavity 1 (g)' }) as HTMLInputElement
    field.focus()
    fireEvent.change(field, { target: { value: '380' } })
    expect(field.dataset.check).toBe('outlier')
    expect(document.activeElement).toBe(field)
    expect(document.getElementById(field.getAttribute('aria-describedby')!)?.textContent).toContain('median')
    fireEvent.click(screen.getByText('1 reading to check'))
    click('Add note')
    fireEvent.change(screen.getByLabelText('Reason for keeping this reading'), { target: { value: 'Weighed twice' } })
    const dialog = screen.getByRole('dialog') as HTMLDialogElement
    fireEvent.submit(dialog.querySelector('form')!)
    if (dialog.open) dialog.close('confirm')
    expect(await screen.findByText('Saved in notes')).toBeTruthy()
    expect(field.value).toBe('380')
    click('Exit press mode')
    click('Dashboard')
    click('Run 1 · 1 reading to check')
    const notes = (screen.getByLabelText('Notes') as HTMLTextAreaElement).value
    expect(notes).toContain('Purged 10 shots')
    expect(notes).toContain('Part weight · Shot 1 · Cavity 1 · 380 g — Weighed twice')
    fireEvent.click(screen.getByText('1 reading to check'))
    click('Show reading')
    const returned = screen.getByRole('spinbutton', { name: 'Shot 1 cavity 1 (g)' })
    expect(document.activeElement).toBe(returned)
    fireEvent.change(returned, { target: { value: '38.19' } })
    expect(screen.queryByText('1 reading to check')).toBeNull()
    expect(returned.hasAttribute('aria-describedby')).toBe(false)
  })

  it('points to an incomplete guide row in the active study', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore the demo study' }))
    fireEvent.click(screen.getByRole('button', { name: /2\s*Molding studies/ }))
    fireEvent.change(screen.getByLabelText(/Fill time, row 2 /), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Dashboard' }))
    fireEvent.click(screen.getByRole('button', { name: 'Viscosity curve · 1 reading to check' }))
    expect(screen.getByLabelText(/Fill time, row 2 /).getAttribute('data-check')).toBe('blank')
    expect(screen.getByLabelText(/Fill time, row 1 /).hasAttribute('data-check')).toBe(false)
  })

  it('shows failed autosaves in Run and clears the alert only after a successful save', async () => {
    vi.spyOn(IndexedDbStudyStore.prototype, 'save').mockRejectedValueOnce(new Error('Quota exceeded'))
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore the demo study' }))
    fireEvent.click(screen.getByRole('button', { name: /4\s*Run/ }))
    fireEvent.click(screen.getByRole('button', { name: '1' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Quota exceeded')
    expect(screen.getByRole('button', { name: 'Save study file' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'retry' } })
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(await screen.findByText('Saved in this browser')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('validates inverted cooling specs in the demo study', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore the demo study' }))
    fireEvent.click(screen.getByRole('button', { name: /Cooling time .*Done/ }))

    const specLow = screen.getByLabelText(/Spec low/) as HTMLInputElement
    const specHigh = screen.getByLabelText(/Spec high/) as HTMLInputElement
    fireEvent.change(specLow, { target: { value: '53' } })
    fireEvent.change(specHigh, { target: { value: '52' } })

    expect(screen.getByText('Spec low must be at or below spec high.')).toBeTruthy()
    expect(screen.getByText(/Spec low is above spec high/)).toBeTruthy()
  })

  it('aborts a run using the accessible native dialog instead of window.prompt', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore the demo study' }))
    fireEvent.click(screen.getByRole('button', { name: /4\s*Run/ }))

    // Open run 1 from the run sheet, reopen it, then abort via the native <dialog>.
    fireEvent.click(screen.getByRole('button', { name: '1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reopen run' }))
    fireEvent.click(screen.getByRole('button', { name: 'Abort run' }))

    const dialog = document.querySelector('dialog.modal') as HTMLDialogElement
    expect(dialog).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Abort run' })).toBeTruthy()

    const reasonInput = screen.getByLabelText('Reason') as HTMLInputElement
    fireEvent.change(reasonInput, { target: { value: 'Heater fault on zone 2' } })
    const form = dialog.querySelector('form')!
    const confirmBtn = dialog.querySelector('button[value="confirm"]') as HTMLButtonElement
    // Dispatch submit with submitter when available, falling back to closing the dialog directly if happy-dom omits SubmitEvent.submitter.
    fireEvent.click(confirmBtn)
    if (dialog.open) {
      fireEvent.submit(form)
      if (dialog.open) dialog.close('confirm')
    }

    expect(await screen.findByText('Aborted: Heater fault on zone 2')).toBeTruthy()
  })

  it('renders Analyze (Model, Optimize, Confirm) and Report views with touch-friendly charts', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore the demo study' }))

    fireEvent.click(screen.getByRole('button', { name: /5\s*Analyze/ }))
    expect(screen.getByText('Analysis of variance')).toBeTruthy()
    expect(screen.getByText('Pareto of standardized effects')).toBeTruthy()
    expect(screen.getByText(/Predicted response/)).toBeTruthy()

    // Tap a Pareto bar to surface a tooltip on touch screens.
    const paretoSvg = screen.getByRole('img', { name: 'Pareto of standardized effects' })
    const barGroup = paretoSvg.querySelector('g[onpointerdown], rect.bar')?.parentElement
    if (barGroup) fireEvent.pointerDown(barGroup)

    fireEvent.click(screen.getByRole('tab', { name: 'Optimize' }))
    fireEvent.click(screen.getByRole('button', { name: 'Find best settings' }))
    expect(screen.getByText('Best settings found')).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: 'Confirm' }))
    expect(screen.getByText('Confirmation runs')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /6\s*Qualification/ }))
    expect(screen.getByRole('heading', { name: 'Qualification flow' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'One-page process sheet' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Process tolerances' }))
    expect(screen.getByRole('tab', { name: 'Tolerances' }).getAttribute('aria-selected')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: /7\s*Report/ }))
    for (const link of screen.getAllByRole('link')) {
      expect(document.querySelector(link.getAttribute('href')!)).toBeTruthy()
    }
    fireEvent.click(screen.getByLabelText('Run table'))
    expect(screen.queryByRole('link', { name: 'Results' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Molding studies' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Optimum and confirmation' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Mold qualification' })).toBeTruthy()
  }, 15000)

  it('does not crash when all runs are archived while Press Mode is active', () => {
    const study = makeTestStudy()
    study.runs = study.runs.map((r) => ({ ...r, archived: true }))
    const ws = { update: vi.fn(), saveFile: vi.fn() } as unknown as Workspace
    render(<RunPanel ws={ws} study={study} go={vi.fn()} initialRun={study.runs[0].id} press={{ active: true, toggle: vi.fn() }} />)
    expect(screen.getByRole('heading', { name: 'Run sheet' })).toBeTruthy()
  })

  it('shows inline confirmation and Go to Run link after replacing runs on Design', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore the demo study' }))
    fireEvent.click(screen.getByRole('button', { name: /3\s*Design/ }))

    fireEvent.click(screen.getByRole('button', { name: 'Replace runs with this design' }))
    const dialog = document.querySelector('dialog.modal') as HTMLDialogElement
    expect(dialog.open).toBe(true)
    const confirmBtn = dialog.querySelector('button[value="confirm"]') as HTMLButtonElement
    fireEvent.click(confirmBtn)
    if (dialog.open) {
      fireEvent.submit(dialog.querySelector('form')!)
      if (dialog.open) dialog.close('confirm')
    }

    expect(await screen.findByText(/✓ Replaced with \d+ runs\./)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Replace runs with this design' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Go to run' }))
    expect(screen.getByRole('heading', { name: 'Run sheet' })).toBeTruthy()
  })

  it('adds a custom run, validates it against the DOE model, and toggles inclusion in the fit', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore the demo study' }))
    fireEvent.click(screen.getByRole('button', { name: /4\s*Run/ }))

    fireEvent.click(screen.getByRole('button', { name: '+ Add custom run' }))
    expect(screen.getByRole('heading', { name: 'Add custom run' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Add & enter results' }))

    // Opens the new custom run in RunMode; enter cavity weights and finish.
    expect(screen.getByText(/Custom run · To do/)).toBeTruthy()
    const [weightCav1] = screen.getAllByLabelText(/Shot 1 cavity 1/)
    const [weightCav2] = screen.getAllByLabelText(/Shot 1 cavity 2/)
    fireEvent.change(weightCav1, { target: { value: '38.2' } })
    fireEvent.change(weightCav2, { target: { value: '38.1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Done, next run' }))
    await screen.findByRole('heading', { name: /Finish run/ })
    const confirmDialog = document.querySelector('dialog.modal') as HTMLDialogElement
    fireEvent.click(confirmDialog.querySelector('button[value="confirm"]') as HTMLButtonElement)
    if (confirmDialog.open) {
      fireEvent.submit(confirmDialog.querySelector('form')!)
      if (confirmDialog.open) confirmDialog.close('confirm')
    }

    expect(await screen.findByText(/Custom run · Done/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /5\s*Analyze/ }))
    expect(screen.getByText('Custom runs check (excluded from model fit)')).toBeTruthy()

    const includeToggle = screen.getByLabelText('Include custom runs in fit') as HTMLInputElement
    expect(includeToggle.checked).toBe(false)
    fireEvent.click(includeToggle)
    expect(includeToggle.checked).toBe(true)
    expect(screen.getByText(/Includes 1 custom \(non-planned\) run in the model fit\./)).toBeTruthy()
    expect(screen.queryByText('Custom runs check (excluded from model fit)')).toBeNull()
  })
})
