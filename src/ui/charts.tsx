import { useId, useMemo, useState, type PointerEvent, type ReactNode } from 'react'
import { ChartInspector } from './ChartInspector'
import { useChartSelection, type ChartSelection, type ChartSource } from './chartSelection'
import { fmt, ticks } from './chartUtils'

/** Small SVG charts for the analysis view. Colors come from the --viz-* tokens in index.css. */

const W = 520
const PAD = { top: 12, right: 16, bottom: 40, left: 56 }

function scale(d0: number, d1: number, r0: number, r1: number) {
  const span = d1 - d0 || 1
  return (v: number) => r0 + ((v - d0) / span) * (r1 - r0)
}

function extent(values: number[], pad = 0.05): [number, number] {
  let lo = Math.min(...values)
  let hi = Math.max(...values)
  if (lo === hi) {
    lo -= 1
    hi += 1
  }
  const p = (hi - lo) * pad
  return [lo - p, hi + p]
}


interface Hover {
  x: number
  y: number
  text: ReactNode
}

function Frame({
  height,
  title,
  children,
  hover,
  desc,
  legend,
  onBackgroundTap,
  selection,
  guideLabel,
}: {
  height: number
  title: string
  children: ReactNode
  hover: Hover | null
  desc?: string
  legend?: [string, string]
  onBackgroundTap?: () => void
  selection?: ChartSelection
  guideLabel?: string
}) {
  return (
    <figure className={selection ? 'chart study-chart' : 'chart'}>
      <figcaption>{title}</figcaption>
      {selection && (
        <div className="chart-key no-print">
          {guideLabel && <span>{guideLabel}</span>}
          <span className="muted">Select a point or use the arrows</span>
        </div>
      )}
      {legend && (
        <div className="legend">
          <span>
            <i className="swatch dot-swatch s1" /> {legend[0]}
          </span>
          <span>
            <i className="swatch dot-swatch s2" /> {legend[1]}
          </span>
        </div>
      )}
      <div className="chart-box">
        <svg
          viewBox={`0 0 ${W} ${height}`}
          role={selection ? 'group' : 'img'}
          aria-label={desc ?? title}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) onBackgroundTap?.()
          }}
        >
          {children}
        </svg>
        {hover && (
          <div className="tooltip" style={{ left: selection ? `clamp(25%, ${(hover.x / W) * 100}%, 75%)` : `${(hover.x / W) * 100}%`, top: `${(hover.y / height) * 100}%` }}>
            {hover.text}
          </div>
        )}
      </div>
      {selection && <ChartInspector selection={selection} />}
    </figure>
  )
}

function YAxis({ y, ticks: t, x0, x1, label }: { y: (v: number) => number; ticks: number[]; x0: number; x1: number; label?: string }) {
  return (
    <g className="axis">
      {t.map((v) => (
        <g key={v}>
          <line x1={x0} x2={x1} y1={y(v)} y2={y(v)} className="grid" />
          <text x={x0 - 6} y={y(v)} dy="0.32em" textAnchor="end">
            {fmt(v)}
          </text>
        </g>
      ))}
      {label && (
        <text transform={`translate(14 ${(y(t[0] ?? 0) + y(t[t.length - 1] ?? 0)) / 2}) rotate(-90)`} textAnchor="middle" className="axis-label">
          {label}
        </text>
      )}
    </g>
  )
}

function XAxis({ x, ticks: t, y0, label, height }: { x: (v: number) => number; ticks: number[]; y0: number; label?: string; height: number }) {
  return (
    <g className="axis">
      <line x1={x(t[0] ?? 0)} x2={x(t[t.length - 1] ?? 0)} y1={y0} y2={y0} className="baseline" />
      {t.map((v) => (
        <text key={v} x={x(v)} y={y0 + 16} textAnchor="middle">
          {fmt(v)}
        </text>
      ))}
      {label && (
        <text x={(PAD.left + W - PAD.right) / 2} y={height - 4} textAnchor="middle" className="axis-label">
          {label}
        </text>
      )}
    </g>
  )
}

export interface BarItem {
  source?: ChartSource
  label: string
  value: number
  /** Shown in the tooltip, e.g. the signed effect. */
  detail?: string
  active: boolean
}

/** Horizontal bars, largest first, with a reference line (Pareto of effects). */
export function ParetoChart({
  title,
  items,
  reference,
  referenceLabel,
  valueLabel,
  keepOrder,
}: {
  title: string
  items: BarItem[]
  reference?: number
  referenceLabel?: string
  valueLabel: string
  /** Keep the given order instead of sorting largest first. */
  keepOrder?: boolean
}) {
  const [hover, setHover] = useState<Hover | null>(null)
  const sorted = keepOrder ? items : [...items].sort((a, b) => b.value - a.value)
  const selection = useChartSelection(sorted)
  const row = selection ? 42 : 22
  const top = selection ? 34 : PAD.top + 14
  // Leave more space for touch layouts, where labels are enlarged on narrow screens.
  const left = Math.min(220, 16 + Math.max(...sorted.map((i) => i.label.length)) * (selection ? 9 : 6))
  const height = top + sorted.length * row + (selection ? 54 : PAD.bottom)
  const max = Math.max(...sorted.map((i) => i.value), reference ?? 0) * 1.05 || 1
  const x = scale(0, max, left, W - PAD.right)
  const t = ticks(0, max, 4)
  const y0 = top + sorted.length * row
  return (
    <Frame title={title} height={height} hover={hover} selection={selection} guideLabel={referenceLabel} onBackgroundTap={() => setHover(null)}>
      {t.map((v) => (
        <line key={v} x1={x(v)} x2={x(v)} y1={top} y2={y0} className="grid" />
      ))}
      <XAxis x={x} ticks={t} y0={y0} label={valueLabel} height={height} />
      {sorted.map((it, i) => {
        const y = top + i * row
        const show = () => setHover({ x: x(it.value), y: y + row / 2, text: <>{it.label}: {it.detail ?? fmt(it.value)}</> })
        return (
          <g
            key={i}
            {...selection?.attributes(i)}
            onPointerEnter={(event) => {
              if (!selection || (event.pointerType === 'mouse' && selection.index !== i)) show()
            }}
            onPointerLeave={() => setHover(null)}
            onPointerDown={selection ? () => setHover(null) : (e) => {
              e.stopPropagation()
              show()
            }}
          >
            <rect x={selection ? 0 : left} y={y} width={W - PAD.right - (selection ? 0 : left)} height={row} fill="transparent" />
            {selection?.index === i && <rect className="chart-selected no-print" x={1} y={y + 1} width={W - PAD.right} height={row - 2} rx={4} />}
            <text x={left - 6} y={y + row / 2} dy="0.32em" textAnchor="end" className="tick-label">
              {selection && it.label.length > 21 ? `${it.label.slice(0, 20)}…` : it.label}
            </text>
            <rect x={left} y={y + 3} width={Math.max(1, x(it.value) - left)} height={row - 6} rx={3} className={it.active ? 'bar' : 'bar muted-bar'} />
            {selection?.points[i].check && <CheckMark x={x(it.value)} y={y + row / 2} />}
          </g>
        )
      })}
      {reference !== undefined && (() => {
        const rx = x(reference)
        const flip = rx > W - PAD.right - 110
        return (
          <g>
            <line x1={rx} x2={rx} y1={top - 4} y2={y0} className="ref" />
            {referenceLabel && (
              <text x={flip ? rx - 4 : rx + 4} y={top - 6} textAnchor={flip ? 'end' : 'start'} className="ref-label">
                {referenceLabel}
              </text>
            )}
          </g>
        )
      })()}
    </Frame>
  )
}

function CheckMark({ x, y }: { x: number; y: number }) {
  return <rect className="chart-flag no-print" x={x - 7} y={y - 7} width={14} height={14} transform={`rotate(45 ${x} ${y})`} />
}

export interface ScatterPoint {
  source?: ChartSource
  x: number
  y: number
  label?: string
  highlight?: boolean
  /** Second categorical series (drawn in series-2 color). */
  group2?: boolean
}

/** Points with optional labels, a fitted reference line through given points, and a zero line. */
export function ScatterChart({
  title,
  points,
  xLabel,
  yLabel,
  line,
  zeroLine,
  labelHighlighted,
  connect,
  band,
  vline,
  legend,
  xTicks,
  tooltip,
  box,
  guideLabel,
  xBand,
  curve,
}: {
  title: string
  points: ScatterPoint[]
  xLabel: string
  yLabel: string
  line?: [ScatterPoint, ScatterPoint]
  zeroLine?: boolean
  labelHighlighted?: boolean
  /** Join the points in x order. */
  connect?: boolean
  /** Shaded y range, e.g. a spec. */
  band?: [number | undefined, number | undefined]
  /** Marked x value, e.g. a suggested setting. */
  vline?: { x: number; label: string }
  /** Names for the two point series. */
  legend?: [string, string]
  /** Fixed x tick values (e.g. cavity numbers). */
  xTicks?: number[]
  tooltip?: (p: ScatterPoint) => string
  /** Outlined region, e.g. a suggested range for two factors. */
  box?: { x: [number, number]; y: [number, number]; label: string }
  /** Explain the reference or shaded interval in the editable study. */
  guideLabel?: string
  xBand?: [number, number]
  /** A line through given (x, y) values, such as smoothed readings, drawn under the points. */
  curve?: { x: number; y: number }[]
}) {
  const [hover, setHover] = useState<Hover | null>(null)
  const selection = useChartSelection(points)
  const padding = selection ? { top: 26, right: 26, bottom: 52, left: 86 } : { ...PAD, left: 74 }
  const height = selection ? 320 : 300
  if (!points.length) return null
  const bandValues = (band ?? []).flatMap((v) => (v === undefined ? [] : [v]))
  const [xl, xh] = extent([...points.map((p) => p.x), ...(vline ? [vline.x] : [])])
  const [yl, yh] = extent([...points.map((p) => p.y), ...(curve ?? []).map((p) => p.y), ...(zeroLine ? [0] : []), ...bandValues])
  const x = scale(xl, xh, padding.left, W - padding.right)
  const y = scale(yl, yh, height - padding.bottom, padding.top)
  const xt = xTicks ?? ticks(xl, xh, selection ? 4 : 5)
  const yt = ticks(yl, yh)
  const clampY = (v: number) => Math.max(padding.top, Math.min(height - padding.bottom, v))
  const ordered = connect ? [...points].sort((a, b) => a.x - b.x) : []
  return (
    <Frame title={title} height={height} hover={hover} selection={selection} guideLabel={guideLabel} legend={legend} onBackgroundTap={() => setHover(null)}>
      {band && (
        <rect
          x={padding.left}
          width={W - padding.right - padding.left}
          y={y(band[1] ?? yh)}
          height={Math.max(0, y(band[0] ?? yl) - y(band[1] ?? yh))}
          className="band"
        />
      )}
      {selection && xBand && xBand[1] > xBand[0] && (
        <rect x={x(xBand[0])} width={x(xBand[1]) - x(xBand[0])} y={padding.top} height={height - padding.bottom - padding.top} className="study-band no-print" />
      )}
      <YAxis y={y} ticks={yt} x0={padding.left} x1={W - padding.right} label={yLabel} />
      <XAxis x={x} ticks={xt} y0={height - padding.bottom} label={xLabel} height={height} />
      {vline && (() => {
        const vx = x(vline.x)
        const flip = vx > W - padding.right - 100
        return (
          <g>
            <line x1={vx} x2={vx} y1={padding.top} y2={height - padding.bottom} className="ref" />
            <text x={flip ? vx - 4 : vx + 4} y={selection ? padding.top - 8 : padding.top + 10} textAnchor={flip ? 'end' : 'start'} className="ref-label">
              {vline.label}
            </text>
          </g>
        )
      })()}
      {box && (
        <g>
          <rect x={x(box.x[0])} y={y(box.y[1])} width={x(box.x[1]) - x(box.x[0])} height={y(box.y[0]) - y(box.y[1])} className="box" />
          <text x={x(box.x[0]) + 4} y={y(box.y[1]) - (selection ? 12 : 4)} className="ref-label">
            {box.label}
          </text>
        </g>
      )}
      {connect && <polyline points={ordered.map((p) => `${x(p.x)},${y(p.y)}`).join(' ')} className="line s1" />}
      {curve && curve.length > 1 && <polyline points={[...curve].sort((a, b) => a.x - b.x).map((p) => `${x(p.x)},${clampY(y(p.y))}`).join(' ')} className="line s1" />}
      {zeroLine && <line x1={padding.left} x2={W - padding.right} y1={y(0)} y2={y(0)} className="ref" />}
      {line && <line x1={x(line[0].x)} x2={x(line[1].x)} y1={clampY(y(line[0].y))} y2={clampY(y(line[1].y))} className="fit-line" />}
      {selection && points.map((p, i) => (
        <circle key={i} cx={x(p.x)} cy={y(p.y)} r={15} fill="transparent" className="point-hit" onClick={() => selection.select(i)} />
      ))}
      {points.map((p, i) => {
        const show = () =>
          setHover({
            x: x(p.x),
            y: y(p.y),
            text: p.source && selection
              ? `${p.source.label} · ${p.source.detail}`
              : tooltip ? tooltip(p) : <>{p.label ? `${p.label}: ` : ''}{fmt(p.y)} at {fmt(p.x)}</>,
          })
        return (
          <g
            key={i}
            {...selection?.attributes(i)}
            onPointerEnter={(event) => {
              if (!selection || (event.pointerType === 'mouse' && selection.index !== i)) show()
            }}
            onPointerLeave={() => setHover(null)}
            onPointerDown={selection ? () => setHover(null) : (e) => {
              e.stopPropagation()
              show()
            }}
          >
            {!selection && <circle cx={x(p.x)} cy={y(p.y)} r={10} fill="transparent" />}
            {selection?.points[i].check && <CheckMark x={x(p.x)} y={y(p.y)} />}
            {selection?.index === i && <circle cx={x(p.x)} cy={y(p.y)} r={12} className="chart-selected no-print" />}
            <circle cx={x(p.x)} cy={y(p.y)} r={p.highlight ? 5 : 4} className={p.group2 ? 'dot g2' : p.highlight ? 'dot' : 'dot muted-dot'} />
            {labelHighlighted && p.highlight && p.label && (
              <text x={x(p.x) - 7} y={y(p.y)} dy="0.32em" textAnchor="end" className="point-label">
                {p.label}
              </text>
            )}
          </g>
        )
      })}
    </Frame>
  )
}

export interface LinePanel {
  title: string
  xs: number[]
  /** One or two series of y values over xs. */
  series: { name: string; ys: number[] }[]
  xLabels?: [string, string]
}

/** Small multiples sharing one y scale (main effects; interaction pairs). */
export function LinePanels({ title, panels, yLabel }: { title: string; panels: LinePanel[]; yLabel: string }) {
  const [hover, setHover] = useState<Hover | null>(null)
  const all = panels.flatMap((p) => p.series.flatMap((s) => s.ys))
  if (!all.length) return null
  const [yl, yh] = extent(all, 0.1)
  const height = 240
  const n = panels.length
  const gap = 12
  const inner = (W - PAD.left - PAD.right - gap * (n - 1)) / n
  const y = scale(yl, yh, height - PAD.bottom, PAD.top + 16)
  const yt = ticks(yl, yh, 4)
  const twoSeries = panels.some((p) => p.series.length > 1)
  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      {twoSeries && (
        <div className="legend">
          {panels[0].series.map((s, i) => (
            <span key={s.name}>
              <i className={`swatch s${i + 1}`} /> {s.name}
            </span>
          ))}
        </div>
      )}
      <div className="chart-box">
        <svg
          viewBox={`0 0 ${W} ${height}`}
          role="img"
          aria-label={title}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) setHover(null)
          }}
        >
          <YAxis y={y} ticks={yt} x0={PAD.left} x1={W - PAD.right} label={yLabel} />
          {panels.map((p, pi) => {
            const x0 = PAD.left + pi * (inner + gap)
            const x = scale(Math.min(...p.xs), Math.max(...p.xs), x0 + 8, x0 + inner - 8)
            return (
              <g key={p.title}>
                <text x={x0 + inner / 2} y={PAD.top + 4} textAnchor="middle" className="panel-title">
                  {p.title.length > inner / 6.5 ? p.title.slice(0, Math.floor(inner / 6.5) - 1) + '…' : p.title}
                </text>
                <line x1={x0} x2={x0 + inner} y1={height - PAD.bottom} y2={height - PAD.bottom} className="baseline" />
                <text x={x(p.xs[0])} y={height - PAD.bottom + 16} textAnchor="middle" className="tick-label">
                  {p.xLabels?.[0] ?? 'Low'}
                </text>
                <text x={x(p.xs[p.xs.length - 1])} y={height - PAD.bottom + 16} textAnchor="middle" className="tick-label">
                  {p.xLabels?.[1] ?? 'High'}
                </text>
                {p.series.map((s, si) => (
                  <g key={s.name}>
                    <polyline points={p.xs.map((xv, i) => `${x(xv)},${y(s.ys[i])}`).join(' ')} className={`line s${si + 1}`} />
                    {[0, ...(p.xs.length > 2 ? [Math.floor(p.xs.length / 2)] : []), p.xs.length - 1].map((i) => {
                      const show = () => setHover({ x: x(p.xs[i]), y: y(s.ys[i]), text: <>{p.title}{p.series.length > 1 ? `, ${s.name}` : ''}: {fmt(s.ys[i])}</> })
                      return (
                        <g
                          key={i}
                          onPointerEnter={show}
                          onPointerLeave={() => setHover(null)}
                          onPointerDown={(e) => {
                            e.stopPropagation()
                            show()
                          }}
                        >
                          <circle cx={x(p.xs[i])} cy={y(s.ys[i])} r={10} fill="transparent" />
                          <circle cx={x(p.xs[i])} cy={y(s.ys[i])} r={4} className={`marker s${si + 1}`} />
                        </g>
                      )
                    })}
                  </g>
                ))}
              </g>
            )
          })}
        </svg>
        {hover && (
          <div className="tooltip" style={{ left: `${(hover.x / W) * 100}%`, top: `${(hover.y / height) * 100}%` }}>
            {hover.text}
          </div>
        )}
      </div>
    </figure>
  )
}

const RAMP = ['#cde2fb', '#b7d3f6', '#9ec5f4', '#86b6ef', '#6da7ec', '#5598e7', '#3987e5', '#2a78d6', '#256abf', '#1c5cab', '#184f95', '#104281', '#0d366b']

function rampColor(t: number): string {
  const i = Math.max(0, Math.min(RAMP.length - 1, Math.round(t * (RAMP.length - 1))))
  return RAMP[i]
}

/** Filled contour (heat map) of a prediction over two coded factors, with design points. */
export function ContourChart({
  title,
  predict,
  xRange,
  yRange,
  xLabel,
  yLabel,
  points,
  format,
  marker,
}: {
  title: string
  predict: (a: number, b: number) => number
  xRange: [number, number]
  yRange: [number, number]
  xLabel: string
  yLabel: string
  points: [number, number][]
  format: (coded: number, axis: 'x' | 'y') => string
  marker?: [number, number]
}) {
  const [hover, setHover] = useState<Hover | null>(null)
  const size = 300
  const height = size + PAD.top + PAD.bottom
  const x = scale(xRange[0], xRange[1], PAD.left, PAD.left + size)
  const y = scale(yRange[0], yRange[1], PAD.top + size, PAD.top)

  const { lo, hi, imgUrl, fallbackCells } = useMemo(() => {
    const n = 60
    const vals: number[] = []
    for (let i = 0; i < n; i++) {
      const a = xRange[0] + ((i + 0.5) / n) * (xRange[1] - xRange[0])
      for (let j = 0; j < n; j++) {
        const b = yRange[0] + ((j + 0.5) / n) * (yRange[1] - yRange[0])
        vals.push(predict(a, b))
      }
    }
    const minV = Math.min(...vals)
    const maxV = Math.max(...vals)
    const tVal = (v: number) => (maxV === minV ? 0.5 : (v - minV) / (maxV - minV))

    let url: string | null = null
    if (typeof document !== 'undefined') {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = n
        canvas.height = n
        const ctx = canvas.getContext('2d')
        if (ctx) {
          for (let i = 0; i < n; i++) {
            for (let j = 0; j < n; j++) {
              ctx.fillStyle = rampColor(tVal(vals[i * n + j]))
              ctx.fillRect(i, n - 1 - j, 1, 1)
            }
          }
          url = canvas.toDataURL()
        }
      } catch {
        url = null
      }
    }

    const fb: { a: number; b: number; color: string }[] = []
    if (!url) {
      const fn = 12
      for (let i = 0; i < fn; i++) {
        const a = xRange[0] + ((i + 0.5) / fn) * (xRange[1] - xRange[0])
        for (let j = 0; j < fn; j++) {
          const b = yRange[0] + ((j + 0.5) / fn) * (yRange[1] - yRange[0])
          fb.push({ a, b, color: rampColor(tVal(predict(a, b))) })
        }
      }
    }
    return { lo: minV, hi: maxV, imgUrl: url, fallbackCells: fb }
  }, [predict, xRange, yRange])

  const inspect = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    if (!(box.width > 0 && box.height > 0)) return
    const u = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width))
    const v = Math.min(1, Math.max(0, 1 - (e.clientY - box.top) / box.height))
    const a = xRange[0] + u * (xRange[1] - xRange[0])
    const b = yRange[0] + v * (yRange[1] - yRange[0])
    setHover({
      x: PAD.left + u * size,
      y: PAD.top + (1 - v) * size,
      text: <>{fmt(predict(a, b))} at {format(a, 'x')}, {format(b, 'y')}</>,
    })
  }

  const fbCw = size / 12
  const xt = ticks(xRange[0], xRange[1], 4)
  const yt = ticks(yRange[0], yRange[1], 4)
  const legendX = PAD.left + size + 24
  return (
    <Frame title={title} height={height} hover={hover} desc={`${title}: predicted values from ${fmt(lo)} to ${fmt(hi)}`} onBackgroundTap={() => setHover(null)}>
      {imgUrl ? (
        <image x={PAD.left} y={PAD.top} width={size} height={size} href={imgUrl} preserveAspectRatio="none" />
      ) : (
        fallbackCells.map((c, i) => (
          <rect key={i} x={x(c.a) - fbCw / 2} y={y(c.b) - fbCw / 2} width={fbCw + 0.5} height={fbCw + 0.5} fill={c.color} pointerEvents="none" />
        ))
      )}
      <rect
        x={PAD.left}
        y={PAD.top}
        width={size}
        height={size}
        fill="transparent"
        onPointerMove={inspect}
        onPointerDown={(e) => {
          e.stopPropagation()
          inspect(e)
        }}
        onPointerLeave={() => setHover(null)}
      />
      {points.map(([a, b], i) => (
        <circle key={i} cx={x(a)} cy={y(b)} r={3.5} className="design-pt" pointerEvents="none" />
      ))}
      {marker && <path d={`M${x(marker[0]) - 7},${y(marker[1])}h14M${x(marker[0])},${y(marker[1]) - 7}v14`} className="optimum-mark" pointerEvents="none" />}
      <g className="axis">
        {xt.map((v) => (
          <text key={v} x={x(v)} y={PAD.top + size + 16} textAnchor="middle">
            {format(v, 'x')}
          </text>
        ))}
        {yt.map((v) => (
          <text key={v} x={PAD.left - 6} y={y(v)} dy="0.32em" textAnchor="end">
            {format(v, 'y')}
          </text>
        ))}
        <text x={PAD.left + size / 2} y={height - 4} textAnchor="middle" className="axis-label">
          {xLabel}
        </text>
        <text transform={`translate(12 ${PAD.top + size / 2}) rotate(-90)`} textAnchor="middle" className="axis-label">
          {yLabel}
        </text>
      </g>
      <g>
        {RAMP.map((c, i) => (
          <rect key={c} x={legendX} y={PAD.top + ((RAMP.length - 1 - i) * size) / RAMP.length} width={14} height={size / RAMP.length + 0.5} fill={c} />
        ))}
        <text x={legendX + 20} y={PAD.top + 8} className="tick-label">
          {fmt(hi)}
        </text>
        <text x={legendX + 20} y={PAD.top + size} className="tick-label">
          {fmt(lo)}
        </text>
      </g>
    </Frame>
  )
}

/** Anchors a label toward the middle of the chart so it doesn't run past the edge. */
function labelAnchor(x: number): 'start' | 'middle' | 'end' {
  return x < W * 0.3 ? 'start' : x > W * 0.7 ? 'end' : 'middle'
}

/** Wireframe 3D surface with a rotation control. */
export function SurfaceChart({
  title,
  predict,
  xRange,
  yRange,
  xLabel,
  yLabel,
  zLabel,
  format = (v) => fmt(v),
}: {
  title: string
  predict: (a: number, b: number) => number
  xRange: [number, number]
  yRange: [number, number]
  xLabel: string
  yLabel: string
  /** Name of the plotted response. */
  zLabel?: string
  /** Formats a factor value on the x or y axis. */
  format?: (v: number, axis: 'x' | 'y') => string
}) {
  const [angle, setAngle] = useState(35)
  const arrowId = useId()
  const n = 16
  const grid: number[][] = []
  for (let i = 0; i <= n; i++) {
    grid.push([])
    for (let j = 0; j <= n; j++) grid[i].push(predict(xRange[0] + (i / n) * (xRange[1] - xRange[0]), yRange[0] + (j / n) * (yRange[1] - yRange[0])))
  }
  const flat = grid.flat()
  const lo = Math.min(...flat)
  const hi = Math.max(...flat)
  const rad = (angle * Math.PI) / 180
  // Sized so the surface, axes and labels stay inside the box at every angle: labels reach
  // radius 1.85 in the base plane, the surface corners √2, and heights span ±1 (base at −1.05).
  // A fixed box keeps the page from changing length (and scrolling) while the plot rotates.
  const scale = 125
  const elev = 0.5
  const zScale = 62
  const reach = 1.85
  const top = 30 + reach * scale * elev + 1.2 * zScale
  const height = Math.ceil(top + reach * scale * elev + 1.05 * zScale + 22)
  // Unit cube coordinates in [-1, 1], rotated about the vertical axis, then tilted.
  const project = (u: number, v: number, w: number): [number, number] => {
    const xr = u * Math.cos(rad) - v * Math.sin(rad)
    const yr = u * Math.sin(rad) + v * Math.cos(rad)
    return [W / 2 + xr * scale, top + yr * scale * elev - w * zScale]
  }
  const zn = (z: number) => (hi === lo ? 0 : ((z - lo) / (hi - lo)) * 2 - 1)
  const u = (i: number) => (i / n) * 2 - 1
  const lines: string[] = []
  for (let i = 0; i <= n; i++) {
    lines.push(grid[i].map((z, j) => project(u(i), u(j), zn(z)).join(',')).join(' '))
    lines.push(grid.map((col, k) => project(u(k), u(i), zn(col[i])).join(',')).join(' '))
  }
  const B = -1.05
  const base = [project(-1, -1, B), project(1, -1, B), project(1, 1, B), project(-1, 1, B)]
  // Axes run from the low corner (−1, −1) toward increasing values, with arrowheads at the high end.
  const xAxis = [project(-1, -1, B), project(1.3, -1, B)]
  const yAxis = [project(-1, -1, B), project(-1, 1.3, B)]
  // The height axis stands at the low or the high-high corner, whichever is further left, so it
  // stays clear of the factor labels at the arrow tips.
  const corners: [number, number][] = [[-1, -1], [1, 1]]
  const [cu, cv] = corners.reduce((best, c) => (project(c[0], c[1], B)[0] < project(best[0], best[1], B)[0] ? c : best))
  const zAxis = [project(cu, cv, -1), project(cu, cv, 1.25)]
  const label = (x: number, y: number, text: string, cls: string, key: string) => (
    <text key={key} x={x} y={y} className={cls} textAnchor={labelAnchor(x)} dominantBaseline="middle">
      {text}
    </text>
  )
  const xName = project(1.5, -1, B)
  const yName = project(-1, 1.5, B)
  const zLo = project(cu, cv, -1)
  const zHi = project(cu, cv, 1)
  const zName = project(cu, cv, 1.25)
  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      <div className="chart-box">
        <svg className="surface-svg" viewBox={`0 0 ${W} ${height}`} role="img" aria-label={`${title}: ${zLabel ?? 'values'} from ${fmt(lo)} to ${fmt(hi)}; ${xLabel} from ${format(xRange[0], 'x')} to ${format(xRange[1], 'x')}; ${yLabel} from ${format(yRange[0], 'y')} to ${format(yRange[1], 'y')}`}>
          <defs>
            <marker id={arrowId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" className="surface-arrowhead" />
            </marker>
          </defs>
          <polygon points={base.map((p) => p.join(',')).join(' ')} className="surface-base" />
          {[xAxis, yAxis, zAxis].map((ax, i) => (
            <line key={i} x1={ax[0][0]} y1={ax[0][1]} x2={ax[1][0]} y2={ax[1][1]} className="surface-axis" markerEnd={`url(#${arrowId})`} />
          ))}
          {lines.map((pts, i) => (
            <polyline key={i} points={pts} className="surface-line" />
          ))}
          {label(xName[0], xName[1], `${xLabel}: ${format(xRange[0], 'x')} to ${format(xRange[1], 'x')}`, 'axis-label', 'xname')}
          {label(yName[0], yName[1], `${yLabel}: ${format(yRange[0], 'y')} to ${format(yRange[1], 'y')}`, 'axis-label', 'yname')}
          {([[zLo, lo], [zHi, hi]] as const).map(([p, v], i) => (
            <text key={i} x={p[0] - 8} y={p[1]} className="tick-label" textAnchor="end" dominantBaseline="middle">
              {fmt(v)}
            </text>
          ))}
          <text x={zName[0]} y={zName[1] - 10} className="axis-label" textAnchor={labelAnchor(zName[0])}>
            {zLabel ?? ''}
          </text>
        </svg>
      </div>
      <p className="muted small">Arrows point toward higher values: each factor runs from its low setting where the two base arrows meet to its high setting at the arrowhead.</p>
      <label className="field">
        <span className="small">Rotate</span>
        <input type="range" min={0} max={360} value={angle} onChange={(e) => setAngle(Number(e.target.value))} />
      </label>
    </figure>
  )
}
