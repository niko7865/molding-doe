// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import App from '../App'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('App UI integration', () => {
  it('validates inverted cooling specs in the demo study', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore the demo study' }))
    fireEvent.click(screen.getByRole('button', { name: /Cooling time/ }))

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

    fireEvent.click(screen.getByRole('button', { name: /7\s*Report/ }))
    expect(screen.getByRole('heading', { name: 'Molding studies' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Optimum and confirmation' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Mold qualification' })).toBeTruthy()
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
