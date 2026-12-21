// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, expect, it } from 'vitest'
import App from '../App'
import { createSavedMachine, serializeLibraryPack } from '../study/library'

beforeEach(() => {
  Object.defineProperty(globalThis, 'indexedDB', {
    value: new IDBFactory(),
    writable: true,
    configurable: true,
  })
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
})

it('opens an empty library from the start screen and supports add, duplicate, edit, delete, and JSON import', async () => {
  render(<App />)
  fireEvent.click(screen.getByRole('button', { name: 'Start a study' }))
  fireEvent.click(await screen.findByRole('button', { name: /Press & material library/ }))

  const modal = within(screen.getByRole('dialog', { name: /Press & material library/i }))
  expect(modal.getByText(/No saved presses yet/i)).toBeTruthy()

  // Add a press
  fireEvent.click(modal.getByRole('button', { name: '+ New press' }))
  fireEvent.change(modal.getByLabelText('Press name'), { target: { value: 'Engel 200t' } })
  fireEvent.change(modal.getByLabelText(/Max shot volume/), { target: { value: '180' } })
  fireEvent.click(modal.getByRole('button', { name: 'Add to library' }))

  await waitFor(() => expect(modal.getByText('Engel 200t')).toBeTruthy())
  expect(modal.getByText(/180 cm³ shot/)).toBeTruthy()

  // Duplicate
  fireEvent.click(modal.getByRole('button', { name: 'Duplicate' }))
  await waitFor(() => expect(modal.getByText('Engel 200t (copy)')).toBeTruthy())

  // Import a JSON pack
  const imported = createSavedMachine({ name: 'Arburg 100t', clampForce: 1000 })
  const packFile = new File([serializeLibraryPack([imported], [])], 'library.json', { type: 'application/json' })
  const fileInput = modal.getByLabelText('Import JSON…', { selector: 'input[type="file"]' })
  fireEvent.change(fileInput, { target: { files: [packFile] } })
  await waitFor(() => expect(modal.getByText('Arburg 100t')).toBeTruthy())
  expect(modal.getByText(/Library imported: 1 added, 0 updated, 0 unchanged\./)).toBeTruthy()

  // Delete copy with confirm dialog
  const copyRow = within(modal.getByText('Engel 200t (copy)').closest('li')!)
  fireEvent.click(copyRow.getByRole('button', { name: 'Delete' }))
  const confirm = within(await screen.findByRole('dialog', { name: 'Delete saved press' }))
  fireEvent.click(confirm.getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(modal.queryByText('Engel 200t (copy)')).toBeNull())
})

it('saves a press from study setup to the library and applies it into a new study with overwrite confirmation', async () => {
  render(<App />)
  fireEvent.click(screen.getByRole('button', { name: 'Start a study' }))
  fireEvent.change(screen.getByLabelText('Study name'), { target: { value: 'Study A' } })
  fireEvent.click(screen.getByRole('button', { name: 'New study' }))
  expect(screen.getByRole('heading', { name: 'Study' })).toBeTruthy()

  // Add press in Study A and save to library
  fireEvent.click(screen.getByRole('button', { name: 'Add press limits' }))
  fireEvent.change(screen.getByLabelText('Press name'), { target: { value: 'Press 7' } })
  fireEvent.change(screen.getByLabelText(/Max shot volume/), { target: { value: '220' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save to library' }))
  await waitFor(() => expect(screen.getByText(/Saved "Press 7" to library\./)).toBeTruthy())

  // Switch to a different press name, then apply Press 7 and confirm cancel keeps modal open
  fireEvent.change(screen.getByLabelText('Press name'), { target: { value: 'Temp Press' } })
  fireEvent.click(screen.getAllByRole('button', { name: /Library/ })[0])
  const modal = within(screen.getByRole('dialog', { name: /Press & material library/i }))
  fireEvent.click(modal.getByRole('button', { name: 'Use' }))

  const confirmCancel = within(await screen.findByRole('dialog', { name: 'Replace study press' }))
  fireEvent.click(confirmCancel.getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('dialog', { name: /Press & material library/i })).toBeTruthy()
  expect((screen.getByLabelText('Press name') as HTMLInputElement).value).toBe('Temp Press')

  // Apply again and confirm replace
  fireEvent.click(modal.getByRole('button', { name: 'Use' }))
  const confirmReplace = within(await screen.findByRole('dialog', { name: 'Replace study press' }))
  fireEvent.click(confirmReplace.getByRole('button', { name: 'Replace' }))

  await waitFor(() => expect((screen.getByLabelText('Press name') as HTMLInputElement).value).toBe('Press 7'))
})

it('auto-seeds 26 IM_DFM default materials once, keeps deletions on reload, and supports Restore defaults', async () => {
  const view = render(<App />)
  fireEvent.click(screen.getByRole('button', { name: 'Start a study' }))
  fireEvent.click(await screen.findByRole('button', { name: /Press & material library.*26 materials/i }))

  const modal = within(screen.getByRole('dialog', { name: /Press & material library/i }))
  expect(modal.getByRole('tab', { name: 'Presses (0)' })).toBeTruthy()
  expect(modal.getByRole('tab', { name: 'Materials (26)' })).toBeTruthy()

  fireEvent.click(modal.getByRole('tab', { name: 'Materials (26)' }))
  expect(modal.getByText('ABS')).toBeTruthy()
  expect(modal.getByText('PC/ABS')).toBeTruthy()

  // Delete ABS
  const absRow = within(modal.getByText('ABS').closest('li')!)
  fireEvent.click(absRow.getByRole('button', { name: 'Delete' }))
  const confirmDel = within(await screen.findByRole('dialog', { name: 'Delete saved material' }))
  fireEvent.click(confirmDel.getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(modal.getByRole('tab', { name: 'Materials (25)' })).toBeTruthy())

  // Remount app — deleted default must NOT resurrect
  view.unmount()
  render(<App />)
  fireEvent.click(screen.getByRole('button', { name: 'Start a study' }))
  fireEvent.click(await screen.findByRole('button', { name: /Press & material library.*25 materials/i }))
  const modal2 = within(screen.getByRole('dialog', { name: /Press & material library/i }))
  fireEvent.click(modal2.getByRole('tab', { name: 'Materials (25)' }))
  expect(modal2.queryByText('ABS')).toBeNull()

  // Edit ASA so Restore defaults prompts before resetting edited entry
  const asaRow = within(modal2.getByText('ASA').closest('li')!)
  fireEvent.click(asaRow.getByRole('button', { name: 'Edit' }))
  fireEvent.change(modal2.getByLabelText('Supplier'), { target: { value: 'My Supplier' } })
  fireEvent.click(modal2.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(modal2.getByText(/My Supplier/)).toBeTruthy())

  // Restore defaults restores ABS and resets ASA after confirmation
  fireEvent.click(modal2.getByRole('button', { name: 'Restore defaults' }))
  const confirmRestore = within(await screen.findByRole('dialog', { name: 'Restore default materials' }))
  fireEvent.click(confirmRestore.getByRole('button', { name: 'Restore defaults' }))
  await waitFor(() => expect(modal2.getByRole('tab', { name: 'Materials (26)' })).toBeTruthy())
  expect(modal2.getByText('ABS')).toBeTruthy()
  expect(modal2.queryByText(/My Supplier/)).toBeNull()
})

it('warns when a library press would change how the study pressures are read', async () => {
  render(<App />)
  fireEvent.click(screen.getByRole('button', { name: 'Explore the demo study' }))
  fireEvent.change(screen.getByLabelText('Workflow step'), { target: { value: 'study' } })
  fireEvent.click((await screen.findAllByRole('button', { name: /^Library/ }))[0])
  const modal = within(screen.getByRole('dialog', { name: /Press & material library/i }))

  const hydraulic = createSavedMachine({ name: 'Press 9', pressureDisplay: 'hydraulic', intensificationRatio: 10 })
  const packFile = new File([serializeLibraryPack([hydraulic], [])], 'library.json', { type: 'application/json' })
  fireEvent.change(modal.getByLabelText('Import JSON…', { selector: 'input[type="file"]' }), { target: { files: [packFile] } })
  await waitFor(() => expect(modal.getByText('Press 9')).toBeTruthy())

  fireEvent.click(modal.getByRole('button', { name: 'Use' }))
  const warning = within(await screen.findByRole('dialog', { name: 'Press pressure setup differs' }))
  expect(warning.getByText(/were read as plastic pressure\. "Press 9" shows hydraulic pressure at 10:1/)).toBeTruthy()
  fireEvent.click(warning.getByRole('button', { name: 'Cancel' }))
  expect((screen.getByLabelText('Press name') as HTMLInputElement).value).toBe('Press 7 (200 ton)')

  // Manual readout toggle inside the Press card warns the same way
  fireEvent.click(modal.getByRole('button', { name: 'Close' }))
  fireEvent.change(screen.getByLabelText('Pressure readout'), { target: { value: 'hydraulic' } })
  const manualWarning = within(await screen.findByRole('dialog', { name: 'Press pressure setup differs' }))
  fireEvent.click(manualWarning.getByRole('button', { name: 'Cancel' }))
  expect((screen.getByLabelText('Pressure readout') as HTMLSelectElement).value).toBe('plastic')
})
