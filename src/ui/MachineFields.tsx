import type { MachineLimit, MachineProfile, Study } from '../study/schema'
import type { Quantity } from '../study/units'
import { NumberField } from './NumberField'

const MACHINE_FIELDS: { key: MachineLimit; label: string; quantity: Quantity }[] = [
  { key: 'maxInjectionPressure', label: 'Max injection pressure', quantity: 'pressure' },
  { key: 'maxInjectionSpeed', label: 'Max injection speed', quantity: 'speed' },
  { key: 'maxShotVolume', label: 'Max shot volume', quantity: 'volume' },
  { key: 'clampForce', label: 'Clamp force', quantity: 'force' },
  { key: 'maxScrewRpm', label: 'Max screw speed', quantity: 'rotation' },
]

export function MachineFields({
  machine,
  units,
  onChange,
  nameRequired,
}: {
  machine: MachineProfile
  units: Study['units']
  onChange: (next: MachineProfile) => void
  nameRequired?: boolean
}) {
  return (
    <>
      <label className="field">
        <span>Press name</span>
        <input
          value={machine.name}
          required={nameRequired}
          onChange={(e) => onChange({ ...machine, name: e.target.value })}
          placeholder="e.g. Press 7 (Engel 200 t)"
        />
      </label>
      <div className="grid">
        <label className="field">
          <span>Pressure readout</span>
          <select
            value={machine.pressureDisplay ?? 'plastic'}
            onChange={(e) => onChange({ ...machine, pressureDisplay: e.target.value === 'hydraulic' ? 'hydraulic' : undefined })}
          >
            <option value="plastic">Plastic (melt) pressure</option>
            <option value="hydraulic">Hydraulic pressure</option>
          </select>
        </label>
        {machine.pressureDisplay === 'hydraulic' && (
          <NumberField
            label="Intensification ratio"
            value={machine.intensificationRatio}
            quantity="none"
            units={units}
            min={1}
            onChange={(v) => onChange({ ...machine, intensificationRatio: v !== undefined && v > 0 ? v : undefined })}
          />
        )}
        {MACHINE_FIELDS.map((f) => (
          <NumberField
            key={f.key}
            label={f.label}
            value={machine[f.key]}
            quantity={f.quantity}
            units={units}
            min={0}
            onChange={(v) => onChange({ ...machine, [f.key]: v !== undefined && v > 0 ? v : undefined })}
          />
        ))}
        <NumberField
          label="Screw diameter"
          value={machine.screwDiameter}
          quantity="length"
          units={units}
          min={0}
          onChange={(v) => onChange({ ...machine, screwDiameter: v !== undefined && v > 0 ? v : undefined })}
        />
      </div>
    </>
  )
}
