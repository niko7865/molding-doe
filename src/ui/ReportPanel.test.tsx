// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { demoStudy } from '../study/demo'
import { confirmationStatus, qualificationFlow } from '../study/qualification'
import { createStudy } from '../study/schema'
import { dashboardData } from './dashboard'
import { ReportPanel } from './ReportPanel'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}

it('prints a standalone summary with dashboard settings, charts and sign-off, preserving section choices', () => {
  const study = demoStudy()
  const print = vi.fn()
  vi.stubGlobal('print', print)
  const { container } = render(<ReportPanel study={study} />)
  const report = within(screen.getByRole('article'))
  const summary = within(report.getByRole('region', { name: 'Executive summary' }))
  const recommendations = summary.getByRole('table', { name: 'Process recommendations' })
  for (const setting of dashboardData(study).settings) {
    expect(recommendations.textContent).toContain(setting.value)
  }
  expect(summary.getAllByRole('img')).toHaveLength(2)
  expect(summary.getByText('Sign-off recorded')).toBeTruthy()
  expect(summary.getByText(/All confirmation averages/)).toBeTruthy()
  expect(summary.getByText('Needs review')).toBeTruthy()
  const bands = container.querySelectorAll('.report-runs table')
  expect(bands.length).toBeGreaterThan(1)
  for (const table of bands) {
    const headings = table.querySelectorAll('th')
    expect(headings[0].textContent).toBe('Run order')
    expect(headings.length).toBeLessThanOrEqual(8)
  }
  fireEvent.click(screen.getByLabelText('Run table'))
  click('Summary only')
  expect(report.queryByRole('heading', { name: 'Analysis' })).toBeNull()
  expect(screen.queryByRole('navigation', { name: 'Report sections' })).toBeNull()
  expect(report.getByRole('heading', { name: 'Executive summary' })).toBeTruthy()
  click('Print or save as PDF')
  expect(print).toHaveBeenCalledTimes(1)
  click('Full report')
  expect(report.getByRole('heading', { name: 'Analysis' })).toBeTruthy()
  expect(report.queryByRole('heading', { name: 'Runs and results' })).toBeNull()
}, 15000)

it('identifies unfinished and skipped studies without inventing settings or sign-off', () => {
  const study = createStudy('New mold')
  study.guide = { viscosity: { skipped: true, rows: [] } }
  render(<ReportPanel study={study} />)
  click('Summary only')
  const summary = within(screen.getByRole('region', { name: 'Executive summary' }))
  expect(summary.getByText('Unfinished')).toBeTruthy()
  expect(summary.getByText('Skipped')).toBeTruthy()
  expect(summary.getByText('Sign-off pending')).toBeTruthy()
  expect(summary.getByText(/No settings can be recommended/)).toBeTruthy()
  expect(summary.queryByText('DOE confirmation')).toBeNull()
  expect(summary.queryByRole('img')).toBeNull()
})

it('withholds outdated DOE conclusions and identifies a signature with unfinished checks', () => {
  const study = demoStudy()
  study.factors.pop()
  study.runs[0].archived = true
  study.qualification!.checklist![0].done = false
  render(<ReportPanel study={study} />)
  const summary = screen.getByRole('region', { name: 'Executive summary' })
  expect(summary.textContent).toContain('Signed with open items')
  expect(summary.textContent).toContain('30 of 30 done')
  expect(summary.textContent).toContain('changed design')
  expect(summary.textContent).not.toContain('Selected DOE setpoint')
  expect(qualificationFlow(study).find((step) => step.id === 'signoff')?.status).toBe('in-progress')
})

it('distinguishes partial, out-of-range and confirmed responses using only planned readings', () => {
  const study = demoStudy()
  const values = study.analysis!.confirmation!.values['dimension:mean']
  values.push(1000)
  expect(confirmationStatus(study).ok).toBe(true)
  values[1] = null
  expect(confirmationStatus(study).detail).toMatch(/8 of 9/)
  expect(qualificationFlow(study).find((step) => step.id === 'doe')?.status).toBe('in-progress')
  values[1] = 1000
  expect(confirmationStatus(study).detail).toContain('Outside expected range')
  expect(confirmationStatus(study).ok).toBe(false)
})

it('shows Outside (incomplete) instead of masking a partial out-of-range confirmation verdict', () => {
  const study = demoStudy()
  const values = study.analysis!.confirmation!.values['dimension:mean']
  values[0] = 1000
  values[1] = null
  render(<ReportPanel study={study} />)
  const verdictCells = Array.from(document.querySelectorAll('#report-optimum ~ .table-wrap td'))
  expect(verdictCells.some((td) => td.textContent === 'Outside (incomplete)')).toBe(true)
})

it('renders the read-only Setup sheet mode with Page 2 water lines and Draft status when unsigned', () => {
  const study = demoStudy()
  render(<ReportPanel study={study} />)
  click('Setup sheet')
  expect(screen.queryByRole('region', { name: 'Executive summary' })).toBeNull()
  const page1 = within(screen.getByRole('article', { name: 'Setup sheet' }))
  expect(page1.getByText('RELEASED')).toBeTruthy()
  expect(page1.getByText(/Developed on press:/)).toBeTruthy()
  expect(page1.getByText('Page 1 of 2')).toBeTruthy()
  expect(page1.queryByText('Water Lines')).toBeNull()
  expect(page1.getByRole('heading', { name: /Transfer Benchmarks/ })).toBeTruthy()

  const page2 = within(screen.getByRole('article', { name: 'Water lines and diagram' }))
  expect(page2.getByText('Page 2 of 2')).toBeTruthy()
  expect(page2.getByText('M1')).toBeTruthy()
  expect(page2.queryByText(/Print duplex/)).toBeNull()

  cleanup()
  const draft = createStudy('Trial mold')
  render(<ReportPanel study={draft} initialMode="setup" />)
  const draftPage = within(screen.getByRole('article', { name: 'Setup sheet' }))
  expect(draftPage.getByText('DRAFT — NOT RELEASED')).toBeTruthy()
  expect(draftPage.getByText('Page 1 of 1')).toBeTruthy()
  expect(screen.queryByRole('article', { name: 'Water lines and diagram' })).toBeNull()
})
