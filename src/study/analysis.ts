import {
  confirmationCheck,
  contains,
  curvatureTest,
  DEFAULT_ALPHA,
  factorialTerms,
  fitModel,
  fractionDefective,
  fromCoded,
  isAllOrNothing,
  optimize,
  reduceModel,
  splitPlotAnalysis,
  standardTerms,
  summarizeCavities,
  termKey,
  termName,
  type ConfirmationResult,
  type CurvatureTest,
  type Fit,
  type FitInput,
  type Goal,
  type OptimumResult,
  type Prediction,
  type Reduction,
  type Region,
  type ResponseGoal,
  type SplitPlotResult,
  type Term,
} from '../stats'
import type { Response, Run, SeriesSettings, Study } from './schema'
import { effectiveShotsPerRun, responseUsesShots, withinRunSd } from './shots'
import { toDisplay, type Quantity } from './units'

/** One analyzable column: a response, or a per-cavity / within-run summary of one. */
export interface Series {
  key: string
  label: string
  responseId: string
  stat: 'value' | 'mean' | 'sd' | 'shotSd' | 'cavity'
  cavity?: number
  /** Unit of the analyzed values (stored metric; analyzed in the study's display units). Fractions and ratings have none. */
  quantity: Quantity
  kind: Response['kind']
}

export function seriesList(study: Study): Series[] {
  const out: Series[] = []
  const hasShots = effectiveShotsPerRun(study) > 1 || study.runs.some((r) => r.shotValues && Object.keys(r.shotValues).length > 0)
  for (const r of study.responses) {
    const quantity: Quantity = r.kind === 'continuous' ? r.quantity : 'none'
    const base = { responseId: r.id, quantity, kind: r.kind }
    const what = r.kind === 'passfail' ? `${r.name} (fraction defective)` : r.name
    if (!r.perCavity || study.cavities === 1) {
      out.push({ ...base, key: `${r.id}:value`, label: what, stat: 'value' })
      if (hasShots && responseUsesShots(r)) {
        out.push({ ...base, key: `${r.id}:shotSd`, label: `${what}, shot-to-shot SD`, stat: 'shotSd' })
      }
      continue
    }
    out.push({ ...base, key: `${r.id}:mean`, label: `${what}, cavity mean`, stat: 'mean' })
    out.push({ ...base, key: `${r.id}:sd`, label: `${what}, spread across cavities (SD)`, stat: 'sd' })
    if (hasShots && responseUsesShots(r)) {
      out.push({ ...base, key: `${r.id}:shotSd`, label: `${what}, shot-to-shot SD`, stat: 'shotSd' })
    }
    for (let c = 0; c < study.cavities; c++) out.push({ ...base, key: `${r.id}:c${c + 1}`, label: `${what}, cavity ${c + 1}`, stat: 'cavity', cavity: c })
  }
  return out
}

export function seriesValue(run: Run, series: Series, response: Response): number | null {
  if (series.stat === 'shotSd') return withinRunSd(run.shotValues?.[response.id])
  const raw = run.results[response.id] ?? []
  const values = response.kind === 'passfail' ? raw.map((v) => (v === null ? null : fractionDefective(v, response.shots ?? 1))) : raw
  switch (series.stat) {
    case 'value':
      return series.cavity !== undefined ? (values[series.cavity] ?? null) : response.perCavity ? summarizeCavities(values).mean : (values[0] ?? null)
    case 'cavity':
      return values[series.cavity ?? 0] ?? null
    case 'mean':
      return summarizeCavities(values).mean
    case 'sd':
      return summarizeCavities(values).sd
  }
}

export interface SeriesData {
  x: number[][]
  /** In the study's display units, so coefficients and predictions read in the units people use. */
  y: number[]
  runs: Run[]
  blocks?: number[]
  wholePlots?: number[]
  /** Runs left out: aborted, not done, or missing this value. */
  excluded: number
}

export function seriesData(study: Study, series: Series, includeCustom = Boolean(study.analysis?.includeCustomRuns)): SeriesData {
  const response = study.responses.find((r) => r.id === series.responseId)!
  const runs: Run[] = []
  const y: number[] = []
  for (const r of [...study.runs].sort((a, b) => a.order - b.order)) {
    if (r.status !== 'done' || !r.coded || r.archived) continue
    if (!includeCustom && r.kind === 'custom') continue
    const v = seriesValue(r, series, response)
    if (v === null || !Number.isFinite(v)) continue
    runs.push(r)
    y.push(toDisplay(v, series.quantity, study.units))
  }
  const blocks = runs.map((r) => r.block ?? 1)
  const wholePlots = runs.map((r) => r.wholePlot ?? 0)
  return {
    x: runs.map((r) => r.coded!),
    y,
    runs,
    blocks: new Set(blocks).size > 1 ? blocks : undefined,
    wholePlots: runs.every((r) => r.wholePlot) ? wholePlots : undefined,
    excluded: study.runs.filter((r) => !r.archived && (includeCustom || r.kind !== 'custom')).length - runs.length,
  }
}

/** The starting model for the design: what the design was built to estimate. */
export function candidateTerms(study: Study): Term[] {
  const k = study.design?.factorIds.length ?? study.factors.length
  switch (study.design?.type) {
    case 'box-behnken':
    case 'central-composite':
      return standardTerms(k, 'quadratic')
    case 'plackett-burman':
      return standardTerms(k, 'linear')
    case 'fractional-factorial':
      return standardTerms(k, 'interactions')
    default:
      return factorialTerms(k, Math.min(k, 4))
  }
}

export function factorNames(study: Study): string[] {
  const ids = study.design?.factorIds ?? study.factors.map((f) => f.id)
  return ids.map((id) => study.factors.find((f) => f.id === id)?.name ?? '?')
}

export interface CustomRunCheck {
  run: Run
  observed: number
  prediction: Prediction
  residual: number
  insidePi: boolean | null
  outsideRange: boolean
}

export interface ErrorEstimateInfo {
  kind: 'replicates' | 'center-points' | 'pooled-terms' | 'none'
  label: string
  keepBorderline: boolean
  note?: string
}

export interface SeriesAnalysis {
  series: Series
  data: SeriesData
  candidates: Term[]
  fit: Fit
  reduction: Reduction | null
  splitPlot: SplitPlotResult | null
  curvature: CurvatureTest | null
  errorEstimate: ErrorEstimateInfo
  includeCustomRuns: boolean
  customChecks: CustomRunCheck[]
  warnings: string[]
}

/** Describes which error estimate backs the p-values, handling REML split-plot strata explicitly. */
export function describeErrorEstimate(a: Pick<SeriesAnalysis, 'data' | 'fit' | 'splitPlot'>, study: Study): ErrorEstimateInfo {
  const centerRuns = a.data.runs.filter((r) => r.kind === 'center').length
  const centerPureDf = Math.max(0, centerRuns - 1)
  const pureErrorDf = a.fit.anova.pureError?.df ?? 0
  const hasReplicates = (study.design?.replicates ?? 1) > 1 || pureErrorDf > centerPureDf
  const hasCenterPoints = centerRuns >= 2
  const keepBorderline = !hasReplicates && !hasCenterPoints
  const kind: ErrorEstimateInfo['kind'] =
    a.fit.dfError === 0 && !a.splitPlot?.ok
      ? 'none'
      : hasReplicates
        ? 'replicates'
        : hasCenterPoints
          ? 'center-points'
          : 'pooled-terms'

  const src = hasReplicates ? 'replicates' : hasCenterPoints ? 'center points' : 'pooled unused terms'
  let label: string
  if (a.splitPlot?.ok) {
    label = `REML split-plot: whole-plot error (${a.splitPlot.wholePlotError.df} DF) for hard-to-change terms; subplot error (${a.splitPlot.subplotError.df} DF, from ${src}) for easy-to-change terms.`
  } else if (kind === 'none') {
    label = 'No residual DF (saturated model; judged with Lenth’s method).'
  } else if (kind === 'replicates') {
    label = `Replicates (pure error, ${pureErrorDf} DF; ${a.fit.dfError} total residual DF).`
  } else if (kind === 'center-points') {
    label = `Center points (pure error, ${pureErrorDf} DF; ${a.fit.dfError} total residual DF).`
  } else {
    label = `Pooled higher-order / unused model terms (${a.fit.dfError} residual DF).`
  }

  return {
    kind,
    label,
    keepBorderline,
    ...(keepBorderline
      ? {
          note: 'No true replicates or center points: p-values rely on unused model terms. Consider keeping borderline terms rather than dropping them and verify with a confirmation run (Johnson p215).',
        }
      : {}),
  }
}

export function settingsFor(study: Study, key: string): SeriesSettings {
  return study.analysis?.series[key] ?? { auto: true }
}

export function analyzeSeries(study: Study, series: Series): SeriesAnalysis {
  const includeCustomRuns = Boolean(study.analysis?.includeCustomRuns)
  const data = seriesData(study, series, includeCustomRuns)
  const candidates = candidateTerms(study)
  const settings = settingsFor(study, series.key)
  const warnings: string[] = []
  if (data.y.length < 3) {
    const earlier = study.runs.filter((r) => r.archived && r.status === 'done').length
    if (earlier > 0) throw new Error(`The design moved to a new region. ${earlier} finished run${earlier === 1 ? ' is' : 's are'} from earlier ranges and left out; finish runs in the new region to analyze it.`)
  }
  if (data.y.length < 3) throw new Error(`Only ${data.y.length} finished run${data.y.length === 1 ? ' has' : 's have'} this value, which is too few to analyze.`)
  if (data.excluded > 0) warnings.push(`${data.excluded} run${data.excluded === 1 ? ' is' : 's are'} left out (not done, aborted, or missing this value).`)
  if ((series.kind === 'rating' || series.kind === 'passfail') && isAllOrNothing(data.y)) {
    warnings.push('This defect never changes across the runs, so the model can’t learn anything from it.')
  }

  const names = factorNames(study)
  const input: FitInput = { x: data.x, y: data.y, terms: candidates, blocks: data.blocks, factorNames: names }
  const htc = (study.design?.factorIds ?? []).flatMap((id, j) => (study.factors.find((f) => f.id === id)?.hardToChange ? [j] : []))
  let reduction: Reduction | null = null
  let fit: Fit
  let splitPlot: SplitPlotResult | null = null

  if (settings.auto) {
    // When a split-plot analysis is available, reduce terms using stratum-specific p-values
    // so whole-plot factors are judged against whole-plot error instead of subplot noise.
    const spInit =
      htc.length && data.wholePlots
        ? splitPlotAnalysis({ x: data.x, y: data.y, terms: candidates, blocks: data.blocks, wholePlots: data.wholePlots, hardToChange: htc, factorNames: names })
        : null
    if (spInit?.ok) {
      const aliasedKeys = new Set(spInit.aliased.map(termKey))
      let terms = spInit.fit.terms.filter((t) => !aliasedKeys.has(termKey(t)))
      let spCur = spInit.aliased.length
        ? splitPlotAnalysis({ x: data.x, y: data.y, terms, blocks: data.blocks, wholePlots: data.wholePlots!, hardToChange: htc, factorNames: names })
        : spInit
      if (spCur.ok) {
        const steps: Reduction['steps'] = []
        for (;;) {
          const removable = spCur.rows.filter((row) => row.term && !terms.some((other) => contains(other, row.term!)))
          const worst = removable.filter((r) => r.p !== null).sort((a, b) => b.p! - a.p!)[0]
          if (!worst || worst.p! <= DEFAULT_ALPHA || terms.length <= 1) break
          steps.push({ term: worst.source, p: worst.p, reason: `${worst.stratum === 'whole' ? 'whole-plot' : 'subplot'} p = ${worst.p!.toFixed(3)} > ${DEFAULT_ALPHA}` })
          terms = terms.filter((t) => termKey(t) !== termKey(worst.term!))
          const next = splitPlotAnalysis({ x: data.x, y: data.y, terms, blocks: data.blocks, wholePlots: data.wholePlots!, hardToChange: htc, factorNames: names })
          if (!next.ok) break
          spCur = next
        }
        splitPlot = spCur
        fit = spCur.fit
        reduction = { fit, terms: fit.terms, steps, method: 'backward', warnings: [] }
      } else {
        reduction = reduceModel(input)
        fit = reduction.fit
        warnings.push(...reduction.warnings)
      }
    } else {
      reduction = reduceModel(input)
      fit = reduction.fit
      warnings.push(...reduction.warnings)
    }
  } else {
    const keys = new Set(settings.terms ?? candidates.map(termKey))
    const terms = candidates.filter((t) => keys.has(termKey(t)))
    fit = fitModel({ ...input, terms })
  }
  if (fit.aliased.length) {
    warnings.push(`Not estimable separately (aliased): ${fit.aliased.map((t) => termName(t, names)).join(', ')}.`)
  }

  if (!splitPlot && htc.length && data.wholePlots) {
    splitPlot = splitPlotAnalysis({ x: data.x, y: data.y, terms: fit.terms, blocks: data.blocks, wholePlots: data.wholePlots, hardToChange: htc, factorNames: names })
  }
  if (splitPlot?.ok && splitPlot.aliased.length > 0) {
    warnings.push(`Confounded with whole plots (not estimable separately): ${splitPlot.aliased.map((t) => termName(t, names)).join(', ')}.`)
  }

  let curvature: CurvatureTest | null = null
  const twoLevel = study.design?.type === 'full-factorial' || study.design?.type === 'fractional-factorial' || study.design?.type === 'plackett-burman'
  if (twoLevel) {
    const centers = data.runs.flatMap((r, i) => (r.kind === 'center' ? [data.y[i]] : []))
    const corners = data.runs.flatMap((r, i) => (r.kind === 'factorial' || r.kind === undefined ? [data.y[i]] : []))
    curvature = curvatureTest(corners, centers)
  }

  const region = designRegion(study)
  const customChecks: CustomRunCheck[] = []
  if (!includeCustomRuns) {
    const response = study.responses.find((r) => r.id === series.responseId)!
    const predictAt = splitPlot?.ok ? splitPlot.predict : fit.predict
    for (const run of [...study.runs].sort((a, b) => a.order - b.order)) {
      if (run.archived || run.kind !== 'custom' || run.status !== 'done' || !run.coded) continue
      const v = seriesValue(run, series, response)
      if (v === null || !Number.isFinite(v)) continue
      const observed = toDisplay(v, series.quantity, study.units)
      const prediction = predictAt(run.coded)
      const residual = observed - prediction.fit
      const insidePi = prediction.pi ? observed >= prediction.pi[0] && observed <= prediction.pi[1] : null
      customChecks.push({ run, observed, prediction, residual, insidePi, outsideRange: pointOutsideRegion(run.coded, region) })
    }
  } else {
    const customInFit = data.runs.filter((r) => r.kind === 'custom')
    if (customInFit.length > 0) {
      warnings.push(`Includes ${customInFit.length} custom (non-planned) run${customInFit.length === 1 ? '' : 's'} in the model fit.`)
      const outRuns = customInFit.filter((r) => pointOutsideRegion(r.coded!, region))
      if (outRuns.length > 0) {
        warnings.push(`Custom run${outRuns.length > 1 ? 's' : ''} ${outRuns.map((r) => r.order).join(', ')} sit${outRuns.length === 1 ? 's' : ''} outside the planned DOE range (extrapolation risk).`)
      }
      const highInfl = customInFit.filter((r) => {
        const idx = data.runs.indexOf(r)
        const ck = fit.cooks[idx]
        return ck !== null && ck > 1
      })
      if (highInfl.length > 0) {
        warnings.push(`Custom run${highInfl.length > 1 ? 's' : ''} ${highInfl.map((r) => r.order).join(', ')} ha${highInfl.length === 1 ? 's' : 've'} high influence (Cook’s distance > 1); compare with custom runs excluded.`)
      }
      const plannedBlocks = new Set(data.runs.filter((r) => r.kind !== 'custom').map((r) => r.block ?? 1))
      const shared = customInFit.filter((r) => plannedBlocks.has(r.block ?? 1))
      if (shared.length > 0) {
        warnings.push(`Custom run${shared.length > 1 ? 's' : ''} ${shared.map((r) => r.order).join(', ')} share${shared.length === 1 ? 's' : ''} a block with planned DOE runs; any shift or material-lot drift can bias effects.`)
      }
      if (data.blocks) {
        const blockCounts = new Map<number, number>()
        for (const b of data.blocks) blockCounts.set(b, (blockCounts.get(b) ?? 0) + 1)
        const isolated = customInFit.filter((r) => blockCounts.get(r.block ?? 1) === 1)
        if (isolated.length > 0) {
          warnings.push(`Custom run${isolated.length > 1 ? 's' : ''} ${isolated.map((r) => r.order).join(', ')} ${isolated.length === 1 ? 'is' : 'are'} alone in ${isolated.length === 1 ? 'its' : 'their'} block, so the block term absorbs ${isolated.length === 1 ? 'it' : 'them'} without informing factor effects.`)
        }
      }
    }
  }

  const errorEstimate = describeErrorEstimate({ data, fit, splitPlot }, study)
  return { series, data, candidates, fit, reduction, splitPlot, curvature, errorEstimate, includeCustomRuns, customChecks, warnings }
}

/** True when a coded point sits outside the tested DOE region box or rotatable sphere. */
export function pointOutsideRegion(coded: number[], region: Region): boolean {
  const eps = 1e-6
  if (region.bounds.some(([lo, hi], j) => coded[j] < lo - eps || coded[j] > hi + eps)) return true
  if (region.radius !== undefined && Math.hypot(...coded) > region.radius + eps) return true
  return false
}

/** The tested region in coded units; anchored to planned DOE runs when present. */
export function designRegion(study: Study): Region {
  const k = study.design?.factorIds.length ?? 0
  const planned = study.runs.flatMap((r) => (r.coded && !r.archived && r.kind !== 'custom' ? [r.coded] : []))
  const coded = planned.length ? planned : study.runs.flatMap((r) => (r.coded && !r.archived ? [r.coded] : []))
  const bounds = Array.from({ length: k }, (_, j): [number, number] => {
    const v = coded.map((c) => c[j])
    return [Math.min(-1, ...v), Math.max(1, ...v)]
  })
  if (study.design?.type === 'central-composite' && study.design.alpha !== 'face-centered') {
    return { bounds, radius: Math.max(...bounds.map((b) => b[1])) }
  }
  return { bounds }
}

/** Coded point → factor id → actual setpoint (metric). */
export function decode(study: Study, coded: number[]): Record<string, number> {
  const ids = study.design?.factorIds ?? []
  return Object.fromEntries(
    ids.map((id, j) => {
      const f = study.factors.find((x) => x.id === id)!
      return [id, fromCoded(coded[j], f.low, f.high)]
    }),
  )
}

export interface OptimizedSeries {
  series: Series
  goal: ResponseGoal
  prediction: Prediction
  desirability: number
}

export interface OptimizationOutcome {
  result: OptimumResult
  settings: Record<string, number>
  items: OptimizedSeries[]
}

/** Goals are stored metric; the models predict in display units, so convert the limits. */
function goalToDisplay(goal: Goal, q: Quantity, study: Study): Goal {
  const d = (v: number) => toDisplay(v, q, study.units)
  switch (goal.kind) {
    case 'none':
      return goal
    case 'target':
      return { kind: 'target', low: d(goal.low), target: d(goal.target), high: d(goal.high) }
    default:
      return { kind: goal.kind, low: d(goal.low), high: d(goal.high) }
  }
}

export function goalsInUse(study: Study): { series: Series; goal: ResponseGoal }[] {
  return seriesList(study).flatMap((series) => {
    const s = settingsFor(study, series.key)
    if (!s.goal || s.goal.kind === 'none') return []
    return [{ series, goal: { goal: goalToDisplay(s.goal, series.quantity, study), importance: s.importance ?? 3 } }]
  })
}

/** Prediction at a coded point using the split-plot mixed model when available. */
export function predictSeries(a: SeriesAnalysis, point: number[], confidence = 0.95): Prediction {
  return a.splitPlot?.ok ? a.splitPlot.predict(point, confidence) : a.fit.predict(point, confidence)
}

export function optimizeStudy(study: Study, fixed?: (number | null)[]): OptimizationOutcome {
  const used = goalsInUse(study)
  if (!used.length) throw new Error('Set a goal for at least one response.')
  const analyses = used.map((u) => analyzeSeries(study, u.series))
  const result = optimize({
    predict: analyses.map((a) => (x: number[]) => predictSeries(a, x).fit),
    goals: used.map((u) => u.goal),
    region: designRegion(study),
    fixed,
    seed: study.design?.seed ?? 1,
  })
  return {
    result,
    settings: decode(study, result.x),
    items: used.map((u, i) => ({ series: u.series, goal: u.goal, prediction: predictSeries(analyses[i], result.x), desirability: result.individual[i] })),
  }
}

export interface ConfirmationOutcome {
  series: Series
  predicted: number
  check: ConfirmationResult | null
  error?: string
}

export function confirmStudy(study: Study): ConfirmationOutcome[] {
  const x = study.analysis?.optimum
  const conf = study.analysis?.confirmation
  if (!x || !conf) return []
  return goalsInUse(study).map(({ series }) => {
    const a = analyzeSeries(study, series)
    const p = predictSeries(a, x)
    const observed = (conf.values[series.key] ?? []).slice(0, conf.runs).flatMap((v) => (v === null ? [] : [toDisplay(v, series.quantity, study.units)]))
    if (!observed.length) return { series, predicted: p.fit, check: null }
    if (a.splitPlot?.ok) return { series, predicted: p.fit, check: a.splitPlot.confirm(x, observed) }
    if (a.fit.mse === null) return { series, predicted: p.fit, check: null, error: 'The model has no error degrees of freedom, so it gives no interval.' }
    return { series, predicted: p.fit, check: confirmationCheck(p.fit, p.leverage, a.fit.mse, a.fit.dfError, observed) }
  })
}
