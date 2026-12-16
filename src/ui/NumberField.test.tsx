// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NumberField } from './NumberField'

afterEach(() => {
  cleanup()
})

describe('NumberField', () => {
  it('preserves trailing decimal input while emitting numeric values and handles clearing', () => {
    const onChange = vi.fn()
    function Harness() {
      const [val, setVal] = useState<number | undefined>(undefined)
      return (
        <NumberField
          label="Length"
          value={val}
          quantity="length"
          units="metric"
          onChange={(v) => {
            onChange(v)
            setVal(v)
          }}
        />
      )
    }
    render(<Harness />)
    const input = screen.getByLabelText(/Length/) as HTMLInputElement
    fireEvent.change(input, { target: { value: '12.' } })
    expect(input.value).toBe('12.')
    expect(onChange).toHaveBeenLastCalledWith(12)

    fireEvent.change(input, { target: { value: '' } })
    expect(input.value).toBe('')
    expect(onChange).toHaveBeenLastCalledWith(undefined)
  })

  it('converts length between metric and imperial while keeping temperature in °F', () => {
    const onLength = vi.fn()
    const { rerender } = render(<NumberField label="Width" value={25.4} quantity="length" units="metric" onChange={onLength} />)
    const widthInput = screen.getByLabelText(/Width/) as HTMLInputElement
    expect(widthInput.value).toBe('25.4')
    expect(screen.getByText(/\(mm\)/)).toBeTruthy()

    rerender(<NumberField label="Width" value={25.4} quantity="length" units="imperial" onChange={onLength} />)
    expect(widthInput.value).toBe('1')
    expect(screen.getByText(/\(in\)/)).toBeTruthy()

    const onTemp = vi.fn()
    render(<NumberField label="Melt temp" value={100} quantity="temperature" units="metric" onChange={onTemp} />)
    const tempInput = screen.getByLabelText(/Melt temp/) as HTMLInputElement
    expect(tempInput.value).toBe('212')
    expect(screen.getByText(/\(°F\)/)).toBeTruthy()
    fireEvent.change(tempInput, { target: { value: '32' } })
    expect(onTemp).toHaveBeenLastCalledWith(0)
  })
})
