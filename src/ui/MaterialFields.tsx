import type { Material, Study } from '../study/schema'
import { FIELDS, isTemperature, type RangeKey } from './materialText'
import { NumberField } from './NumberField'

export function MaterialFields({
  material,
  units,
  onChange,
  nameRequired,
}: {
  material: Material
  units: Study['units']
  onChange: (next: Material) => void
  nameRequired?: boolean
}) {
  const setRange = (key: RangeKey, side: 'low' | 'high', v: number | undefined) => {
    const r = { ...material[key], [side]: v }
    onChange({ ...material, [key]: r.low === undefined && r.high === undefined ? undefined : r })
  }
  const text = (key: 'name' | 'supplier' | 'notes', v: string) =>
    onChange({ ...material, [key]: key === 'name' || v ? v : undefined })

  return (
    <>
      <div className="grid">
        <label className="field">
          <span>Resin and grade</span>
          <input
            value={material.name}
            required={nameRequired}
            onChange={(e) => text('name', e.target.value)}
            placeholder="e.g. ABS, general purpose"
          />
        </label>
        <label className="field">
          <span>Supplier</span>
          <input value={material.supplier ?? ''} onChange={(e) => text('supplier', e.target.value)} />
        </label>
      </div>
      <div className="grid">
        {FIELDS.flatMap((f) => {
          const quantity = f.quantity ?? 'none'
          if ('value' in f)
            return [
              <NumberField
                key={f.value}
                label={f.label}
                value={material[f.value]}
                quantity={quantity}
                unit={f.unit}
                units={units}
                min={isTemperature(f) ? undefined : 0}
                onChange={(v) => onChange({ ...material, [f.value]: v })}
              />,
            ]
          const [lowLabel, highLabel] = f.range === 'dryTime' ? ['min', 'max'] : ['low', 'high']
          return (['low', 'high'] as const).map((side) => (
            <NumberField
              key={f.range + side}
              label={`${f.label}, ${side === 'low' ? lowLabel : highLabel}`}
              value={material[f.range]?.[side]}
              quantity={quantity}
              unit={f.unit}
              units={units}
              min={isTemperature(f) ? undefined : 0}
              onChange={(v) => setRange(f.range, side, v)}
            />
          ))
        })}
      </div>
      <label className="field">
        <span>Notes</span>
        <textarea
          rows={2}
          value={material.notes ?? ''}
          onChange={(e) => text('notes', e.target.value)}
          placeholder="e.g. dry in a desiccant dryer, dew point -40 °F; melt flow at 220 °C / 10 kg"
        />
      </label>
    </>
  )
}
