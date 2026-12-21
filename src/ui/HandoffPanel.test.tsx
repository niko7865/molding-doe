// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import App from '../App'
import { downloadBlob } from '../export/download'
import { parseStudy, serializeStudy } from '../study/file'
import { makeTestStudy } from '../study/testStudy'

vi.mock('../export/download', () => ({ downloadBlob: vi.fn() }))

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  vi.clearAllMocks()
})

function click(name: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name }))
}

function load(label: string, data: string) {
  const file = new File([data], 'Housing.doe.json', { type: 'application/json' })
  fireEvent.change(screen.getByLabelText(label), { target: { files: [file] } })
}

function lastDownload() {
  const [text, , name] = vi.mocked(downloadBlob).mock.calls.at(-1)!
  return { text: String(text), name }
}

it('hands off a study, records a measurement and reviews a return without changing the master until applied', async () => {
  const master = makeTestStudy()
  master.doe = true
  render(<App />)
  load('Open study file…', serializeStudy(master))
  await screen.findByText('Study dashboard')
  click('Prepare press copy')
  fireEvent.change(screen.getByLabelText('Technician or shift (optional)'), { target: { value: 'Night shift' } })
  fireEvent.change(screen.getByLabelText('Instructions (optional)'), { target: { value: 'Measure both cavities' } })
  fireEvent.change(screen.getByLabelText('Start in press mode with'), { target: { value: 'run' } })
  click('Download press copy')
  const issued = lastDownload()
  expect(issued.name).toBe('Housing - press.doe.json')
  expect(parseStudy(issued.text).handoff?.masterId).toBe(master.id)
  click(/1\s*Study/)
  click('Close')
  load('Open study file…', issued.text)
  await screen.findByText('Measure both cavities')
  click('Press mode')
  expect(screen.getByRole('heading', { name: 'Run 1 of 2' })).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Cavity 1 (g)'), { target: { value: '12.2' } })
  fireEvent.change(screen.getByLabelText('Cavity 2 (g)'), { target: { value: '12.3' } })
  click('Download results')
  const returned = lastDownload()
  expect(returned.name).toBe('Housing - results.doe.json')
  click('Exit press mode')
  click(/1\s*Study/)
  click('Close')
  master.runs[0].results.weight[0] = 12.1
  load('Open study file…', serializeStudy(master))
  await screen.findByText('Study dashboard')
  load('Merge results from file…', returned.text)
  await screen.findByText('Review returned results')
  expect(screen.getByText(/· Run 1/)).toBeTruthy()
  expect((screen.getByRole('button', { name: 'Apply merge' }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('radio', { name: /Use file.*12.2 g/ }))
  click('Cancel')
  click(/1\s*Study/)
  click('Save study file')
  expect(parseStudy(lastDownload().text).runs[0].results.weight).toEqual([12.1, null])
  load('Merge results from file…', returned.text)
  await screen.findByText('Review returned results')
  fireEvent.click(screen.getByRole('radio', { name: /Use file.*12.2 g/ }))
  click('Apply merge')
  click('Save study file')
  const result = parseStudy(lastDownload().text)
  expect(result.id).toBe(master.id)
  expect(result.runs[0].results.weight).toEqual([12.2, 12.3])
  click('Revision history')
  fireEvent.click(await screen.findByRole('button', { name: /Before results merge/ }))
  click('Download version')
  expect(parseStudy(lastDownload().text).runs[0].results.weight).toEqual([12.1, null])
  click('Restore this version')
  await screen.findByText(/Version restored/)
  click('Close history')
  click(/1\s*Study/)
  click('Save study file')
  expect(parseStudy(lastDownload().text).runs[0].results.weight).toEqual([12.1, null])
}, 15000)
