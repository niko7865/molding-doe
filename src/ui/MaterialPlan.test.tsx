// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { createStudy } from '../study/schema'
import App from '../App'
import { MaterialPlan } from './MaterialPlan'
import { ReportPanel } from './ReportPanel'
import 'fake-indexeddb/auto'

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
})

it('updates fixed bars and the detailed report from shared dashboard inputs', () => {
  render(<App />)
  fireEvent.click(screen.getByRole('button', { name: 'Explore the demo study' }))
  const panel = screen.getByRole('region', { name: 'Material & cycle plan' })
  const view = within(panel)
  expect(view.getAllByRole('spinbutton')).toHaveLength(4)
  expect(panel.querySelector('.plan-bars :is(button, input, details)')).toBeNull()
  const first = panel.querySelector<HTMLElement>('.plan-track > span')!
  const width = first.style.width
  fireEvent.click(view.getByRole('button', { name: 'Resin (kg)' }))
  expect(first.style.width).not.toBe(width)
  fireEvent.change(view.getByLabelText(/Full shot weight/), { target: { value: '100' } })
  fireEvent.change(view.getByLabelText(/Purge allowance/), { target: { value: '2' } })
  fireEvent.change(view.getByLabelText(/Resin reserve/), { target: { value: '0' } })
  fireEvent.change(view.getByLabelText(/Cycle time/), { target: { value: '30' } })
  expect(view.getByText('44.70 kg')).toBeTruthy()
  expect(view.getByText('3h 37m')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'View report' }))
  const report = within(screen.getByRole('article'))
  expect(report.getByText('44.70 kg')).toBeTruthy()
  expect(report.getByRole('region', { name: 'Material & cycle plan' }).querySelector('input')).toBeNull()
  fireEvent.click(screen.getByLabelText('Material and cycle plan'))
  expect(report.queryByText('44.70 kg')).toBeNull()
}, 15000)

it('keeps shot estimates available before setup and displays imperial weight in oz and lb', () => {
  const study = createStudy('Starter')
  const { rerender } = render(<MaterialPlan study={study} />)
  expect(screen.getByText('Needs shot weight')).toBeTruthy()
  expect(screen.getByText('Needs cycle time')).toBeTruthy()
  expect(screen.getByText('165')).toBeTruthy()
  rerender(<MaterialPlan study={{ ...study, units: 'imperial', planning: { shotGrams: 28.349523125, purgeKg: 0.45359237, reservePercent: 0 } }} />)
  expect(screen.getByText(/1 oz per full shot/)).toBeTruthy()
  expect(screen.getByText('10.94 lb')).toBeTruthy()
})

it('offers the plan without DOE and keeps the executive summary compact', () => {
  render(<ReportPanel study={createStudy('Starter')} />)
  expect(screen.getByRole('link', { name: 'Material plan' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Summary only' }))
  expect(screen.queryByRole('region', { name: 'Material & cycle plan' })).toBeNull()
})

it('shares full shot weight between Study setup and the Material & cycle plan', () => {
  render(<App />)
  fireEvent.click(screen.getByRole('button', { name: 'Start a study' }))
  fireEvent.change(screen.getByLabelText('Study name'), { target: { value: 'Shot sync test' } })
  fireEvent.click(screen.getByRole('button', { name: 'New study' }))

  fireEvent.change(screen.getByLabelText(/Full shot weight/), { target: { value: '50' } })
  fireEvent.click(screen.getByRole('button', { name: 'Dashboard' }))

  const panel = within(screen.getByRole('region', { name: 'Material & cycle plan' }))
  expect((panel.getByLabelText(/Full shot weight/) as HTMLInputElement).value).toBe('50')
  expect(panel.queryByText('Needs shot weight')).toBeNull()
  expect(panel.getByRole('button', { name: 'Resin (kg)' }).hasAttribute('disabled')).toBe(false)
})
