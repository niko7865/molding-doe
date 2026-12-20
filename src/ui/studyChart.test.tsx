// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import App from '../App'
import { GUIDE_STUDIES } from '../guide/info'
import type { GuideKey } from '../guide/studies'
import { demoStudy } from '../study/demo'
import { GuideResult } from './GuidePanel'

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
})

function switchStudy(key: GuideKey) {
  fireEvent.change(screen.getByLabelText('Active molding study'), { target: { value: key } })
}

function open(key: GuideKey) {
  render(<App />)
  fireEvent.click(screen.getByRole('button', { name: 'Explore the demo study' }))
  fireEvent.click(screen.getByRole('button', { name: /2\s*Molding studies/ }))
  switchStudy(key)
}

const chart = () => within(screen.getByRole('figure'))
const point = (name: RegExp | string) => chart().getByRole('button', { name })
const jump = () => fireEvent.click(point('Show reading'))

describe('interactive study charts', () => {
  it('replaces the chart on each study change and keeps every link connected to an editable reading', () => {
    open('viscosity')
    for (const { key } of GUIDE_STUDIES) {
      switchStudy(key)
      expect(chart().getByRole('button', { pressed: true })).toBeTruthy()
      jump()
      expect(document.activeElement?.tagName).toBe('INPUT')
      expect(document.activeElement?.id).toMatch(/^reading-main-/)
    }
  })

  it('preserves duplicate and unsorted row identities and supports keyboard navigation', () => {
    open('cooling')
    const time = screen.getByLabelText(/Cooling time, row 1 /)
    fireEvent.change(time, { target: { value: '18' } })
    const value = screen.getByLabelText(/Boss height, row 1 /)
    fireEvent.change(value, { target: { value: '52.45' } })
    const p = point(/^Row 1\./)
    fireEvent.click(p)
    expect(p.getAttribute('aria-pressed')).toBe('true')
    jump()
    expect(document.activeElement).toBe(value)
    fireEvent.keyDown(p, { key: 'ArrowRight' })
    expect(point(/^Row 7\./).getAttribute('aria-pressed')).toBe('true')
    jump()
    expect(document.activeElement).toBe(screen.getByLabelText(/Boss height, row 7 /))
    fireEvent.keyDown(point(/^Row 7\./), { key: 'Home' })
    expect(point(/^Row 2\./).getAttribute('aria-pressed')).toBe('true')
  })

  it('marks an outlier once and maps each cavity mean to its actual shots despite blanks', () => {
    open('balance')
    const shot = screen.getByLabelText(/Cavity 2, row 3 /)
    fireEvent.change(screen.getByLabelText(/Cavity 2, row 2 /), { target: { value: '' } })
    fireEvent.change(shot, { target: { value: '27' } })
    fireEvent.click(point('1 point to check'))
    expect(point(/Row 3 · Cavity 2.*Possible outlier/).getAttribute('aria-pressed')).toBe('true')
    jump()
    expect(document.activeElement).toBe(shot)
    fireEvent.click(point(/Cavity 2 mean/))
    const sources = chart().getByLabelText('Source reading')
    expect(within(sources).queryByRole('option', { name: /Shot 2/ })).toBeNull()
    const option = within(sources).getByRole('option', { name: /Shot 3/ }) as HTMLOptionElement
    fireEvent.change(sources, { target: { value: option.value } })
    jump()
    expect(document.activeElement).toBe(shot)
    fireEvent.change(shot, { target: { value: '17.19' } })
    expect(chart().queryByText(/point to check/)).toBeNull()
  })

  it('allows inspection of a specific shot behind a recovery range in press mode', () => {
    open('screwRecovery')
    fireEvent.click(screen.getByRole('button', { name: 'Press mode' }))
    const shot = screen.getByLabelText(/Shot 2, row 3 /)
    fireEvent.change(shot, { target: { value: '45' } })
    fireEvent.click(point('1 point to check'))
    jump()
    expect(document.activeElement).toBe(shot)
  })

  it('does not show a cooling interval for reversed limits or expose controls in the report', () => {
    open('cooling')
    expect(chart().getByText(/In spec ·/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/Spec low/), { target: { value: '55' } })
    expect(chart().queryByText(/In spec ·/)).toBeNull()
    cleanup()
    const study = demoStudy()
    render(<>{GUIDE_STUDIES.map(({ key }) => <GuideResult key={key} study={study} k={key} />)}</>)
    expect(screen.getAllByRole('figure')).toHaveLength(7)
    expect(screen.queryByRole('button', { name: 'Show reading' })).toBeNull()
  })
})
