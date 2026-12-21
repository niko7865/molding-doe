# Molding process development

A browser-only tool for developing a plastic injection molding process: it opens on an introduction, guides the seven scientific molding studies (viscosity curve, cavity balance, pressure drop, process window, gate seal, cooling time, screw recovery), and can optionally design, run and analyze a DOE on top. Review mold qualification and sign-off before printing the report.

See [docs/PLAN.md](docs/PLAN.md) for the plan.

## Study dashboard

Open a study or the demo to see the mold setup, measurement progress, suggested settings and warnings. Select a setting to review its source measurements. Continue development opens the next unfinished study, DOE task or qualification step. A skipped study contributes no settings. The dashboard uses the same units and calculations as the guide, and opening it leaves the study file unchanged.

### Material and cycle plan

Use the dashboard to estimate resin and cycling time for the entire study, including completed steps. Enter the weight of one full shot (all cavities and runners together) and the cycle time from study setup. The bars compare collected and settling shots. Switch to **Resin** to compare their estimated weights. Net resin excludes allowances. The staging total adds a reserve (10% by default) to net resin, then adds the purge allowance once. Purge, heat-up and setup time are excluded. These are planning estimates, not measured consumption.

The plan uses each study’s row count or its starter layout when empty. Skipped studies and single-cavity balance are excluded.

| Study | Collected shots | Settling shots | Estimated fill |
| --- | --- | --- | --- |
| Viscosity curve | 1 per speed | 2 per speed | 95% |
| Cavity balance | 1 per row | 3 total | 95%, plus optional short shots at their entered fill or 50% if blank |
| Pressure drop | 1 per segment | 1 per segment | 45% average |
| Process window | 2 per setting, initially a 3 × 3 grid | 3 per setting | Full |
| Gate seal | 2 per step including separate pack and hold | 2 per step | Full |
| Cooling time and screw recovery | 3 per step | 2 per step | Full |

DOE uses active, non-aborted runs in run order. Each run collects the largest of its planned collection, configured measured shots per run and pass/fail sample sizes, with consecutive samples. The estimate excludes optional extra cycles between kept shots. It adds run-sheet discards (three shots when barrel usage is unknown) and one shot per planned confirmation run (three by default). A disabled or outdated DOE contributes no shots.

The full report includes a read-only copy of the plan. Deselect **Material and cycle plan** to omit it.

## Printable study report

Open **Report** and choose **Summary only** or **Full report**, then **Print or save as PDF**. The summary includes study progress, the qualification checklist and sign-off, process suggestions with their sources, and up to two charts from completed studies. The summary also identifies unfinished work and readings to review. The full report adds the selected detail sections. Switching views preserves your selections.

The summary distinguishes molding study suggestions from the selected DOE setpoint. Confirmation uses the planned readings for each response goal and reports incomplete or out-of-range results. Archived runs remain in the detailed run table and are excluded from active progress. Printed tables repeat the run order across column groups and display up to seven significant digits. Use Excel or CSV for more precision.

## Revision history

Open **Revision history** beside the save status to save a named checkpoint or review an earlier version. The review shows the changed areas and compares the study name, cavity count and completed runs. **Download version** saves a separate study file. **Restore this version** replaces the whole working copy and saves the current one as **Before restore** so you can undo it.

The app captures a recovery point before the first edit after opening a study and on the next edit after five minutes since the last checkpoint. It also captures the prior version before a results merge, a changed file import with the same study ID, a restore, a cavity count change, a DOE redesign or removal of measurement rows. Autosave continues between checkpoints.

Each study or press copy keeps its latest 20 checkpoints, including named ones, in this browser. Removing the study or clearing site data also removes its history. In session-only mode, history lasts until reload. Download important versions to keep them longer or move them to another device. Exported study files contain only the selected version.

## Technician handoff

1. On the master dashboard, choose **Prepare press copy**. Add a shift, instructions and a starting task if needed. Download the full study and transfer the `- press.doe.json` file to the tablet.
2. On the tablet, choose **Open study file**, check the assignment and enter **Press mode**. To resume later, select the saved press copy in **In this browser**. Opening the file again starts a separate copy.
3. Choose **Download results** and transfer the `- results.doe.json` file back. Partial readings are included. Both devices need a version with handoff support. There is no automatic sync.
4. In the original master, choose **Merge results from file**. Review the changes, choose which conflicting values to keep, and optionally download a master backup. **Apply merge** updates the master. **Cancel** leaves it unchanged.

The handoff returns molding study data and DOE results, including run notes and statuses. DOE readings are compared by shot and cavity. A decision on a molding study table, short-shot series or pack-and-hold group replaces that entire group. The master retains its design, response specifications, analysis and qualification records.

## Development

```sh
npm install
npm run dev      # local dev server
npm test         # stats engine unit tests
npm run lint
npm run build    # typecheck + production build (with offline service worker)
```

Pushes to `main` deploy to GitHub Pages at https://niko7865.github.io/molding-doe/.

## Layout

- `src/stats/` - the statistics engine, pure TypeScript with no UI imports:
  - `designs/` - full and fractional factorials (with alias structure), Plackett–Burman, Box–Behnken, central composite, and the run builder (center points, replicates, blocks, seeded random order, hard-to-change grouping).
  - `model/` - least-squares fits with ANOVA, lack of fit, diagnostics and prediction intervals; Lenth's method; curvature test; automatic term selection; split-plot analysis.
  - `optimize/` - desirability optimizer and confirmation-run check.
  - `model/textbook.test.ts` pins results to worked examples from Montgomery, *Design and Analysis of Experiments*.
- `src/study/` - the study file: schema, units, factor presets, press limits, material datasheet values and the process settings recorded with each molding study, save/open, merge of tablet results, sequential growth (fold-over, axial points, a new region), the browser's auto-saved working copies, analysis glue and the demo study.
- `src/guide/` - the seven scientific molding studies (viscosity curve, cavity balance, pressure drop, process window, gate seal, cooling time, screw recovery): their math, suggestions and status.
- `src/export/` - CSV and Excel (.xlsx) export of the run table, written without a library.
- `src/ui/` - React components.
- `src/app/` - app-level structure shared by the UI: the workflow steps, with the DOE ones shown only when a study has the DOE stage on.
