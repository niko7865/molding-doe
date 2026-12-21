// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import App from '../App'
import { IndexedDbStudyStore } from '../study/storage'
import { CHECKPOINT_INTERVAL } from '../study/history'

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
})

function click(name: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name }))
}

function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

function start() {
  render(<App />)
  click('Start a study')
  change('Study name', 'Trial A')
  click('New study')
  click(/1\s*Study/)
}

it('groups routine edits, captures the latest pending edit and restores a named checkpoint reversibly', async () => {
  start()
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  change('Name', 'Trial B')
  change('Name', 'Trial C')
  clock.mockReturnValue(now + CHECKPOINT_INTERVAL)
  change('Name', 'Trial D')
  clock.mockRestore()
  click('Revision history')
  const list = await screen.findByRole('list', { name: 'Saved versions' })
  expect(within(list).getAllByRole('button')).toHaveLength(2)
  click(/Automatic checkpoint/)
  expect(screen.getByText('Trial C')).toBeTruthy()
  click('Back')
  change('Checkpoint name (optional)', 'After inspection')
  click('Save checkpoint')
  await screen.findByText('Checkpoint saved.')
  click('Close history')
  change('Name', 'Trial E')
  change('Cavities in the mold', '3')
  click('Revision history')
  fireEvent.click(await screen.findByRole('button', { name: /Before cavity count change/ }))
  expect(within(screen.getByRole('table', { name: 'Version comparison' })).getAllByText('Trial E')).toHaveLength(2)
  click('Back')
  click(/After inspection/)
  click('Restore this version')
  await screen.findByText(/Version restored/)
  expect(screen.getByRole('heading', { name: 'Trial D' })).toBeTruthy()
  click(/Before restore/)
  click('Restore this version')
  await screen.findByText(/Version restored/)
  expect(screen.getByRole('heading', { name: 'Trial E' })).toBeTruthy()
  expect(screen.getByText('3 cavities')).toBeTruthy()
}, 15000)

it('leaves the working copy intact if storage rejects a restore and allows retry', async () => {
  start()
  change('Name', 'Trial B')
  click('Revision history')
  fireEvent.click(await screen.findByRole('button', { name: /Before edits/ }))
  vi.spyOn(IndexedDbStudyStore.prototype, 'save').mockRejectedValueOnce(new Error('Quota exceeded'))
  click('Restore this version')
  expect((await screen.findByRole('alert')).textContent).toContain('Quota exceeded')
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Trial B')
  click('Restore this version')
  await screen.findByText(/Version restored/)
  expect(screen.getByRole('heading', { name: 'Trial A' })).toBeTruthy()
})
