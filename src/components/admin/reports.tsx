import { useState } from 'react'
import { Download, Printer } from 'lucide-react'
import { toast } from 'sonner'
import {
  reportMetrics,
  reportNotes,
  type Metric,
  type Report,
  type ReportRow,
} from '@/lib/phase-three'
import {
  ownerEndpoint,
  ownerPost,
  ownerPostOptions,
} from '@/lib/phase-three-api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Empty, Panel, Select, pretty } from './admin-ui'

const metrics = Object.keys(reportMetrics) as Metric[]
const shortDate = (value: string) => value.slice(0, 10)
const whole = new Intl.NumberFormat('en-US')
const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 6,
})
const format = (value: number | null, metric?: Metric) =>
  value === null
    ? '—'
    : metric === 'estimated_usd'
      ? dollars.format(value)
      : whole.format(value)

function Comparison({ report }: { report: Report }) {
  const current = report.rows.find(
    (row) => row.series === 'current' && row.summary,
  )
  const previous = report.rows.find(
    (row) => row.series === 'previous' && row.summary,
  )
  if (!current || !previous) return null
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">
          Period summary (UTC, end exclusive)
        </caption>
        <thead className="bg-muted/50">
          <tr>
            <th scope="col" className="p-3">
              Metric
            </th>
            <th scope="col" className="p-3">
              Current
              <br />
              <span className="text-xs font-normal">
                {shortDate(current.start)} – {shortDate(current.end)}
              </span>
            </th>
            <th scope="col" className="p-3">
              Previous
              <br />
              <span className="text-xs font-normal">
                {shortDate(previous.start)} – {shortDate(previous.end)}
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {metrics.map((metric) => (
            <tr key={metric} className="border-t">
              <th scope="row" className="p-3 font-medium">
                {reportMetrics[metric]}
              </th>
              <td className="p-3 tabular-nums">
                {format(current[metric], metric)}
              </td>
              <td className="p-3 tabular-nums">
                {format(previous[metric], metric)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Trends({ rows, options }: { rows: ReportRow[]; options: string[] }) {
  const [metric, setMetric] = useState('active')
  const feature = metric.startsWith('feature:') ? metric.slice(8) : null
  const label = feature
    ? `${pretty(feature)} actions`
    : reportMetrics[metric as Metric]
  const values = rows.map((row) =>
    feature
      ? row.features
        ? (row.features[feature] ?? 0)
        : null
      : row[metric as Metric],
  )
  const scale = Math.max(0, ...values.map((value) => value ?? 0))
  const step = 584 / Math.max(1, rows.length)
  return (
    <div className="space-y-4 p-5">
      <Select
        label="Trend metric"
        value={metric}
        options={[
          ...metrics.map((key): [string, string] => [key, reportMetrics[key]]),
          ...options.map((feature): [string, string] => [
            `feature:${feature}`,
            `${pretty(feature)} actions`,
          ]),
        ]}
        onChange={setMetric}
      />
      {!rows.length || values.every((value) => value === null) ? (
        <Empty text="No measurements for this metric in this period." />
      ) : (
        <figure className="space-y-2">
          <figcaption className="flex flex-wrap justify-between gap-1 text-sm">
            <span className="font-semibold">{label}</span>
            <span className="text-xs text-muted-foreground">
              Peak: {format(scale, metric as Metric)}
            </span>
          </figcaption>
          <svg
            viewBox="0 0 600 160"
            className="aspect-[3/1] max-h-56 w-full rounded-xl border bg-muted/30 text-primary"
            role="img"
            aria-label={`${label} by reporting bucket. Values are in the detail table.`}
            preserveAspectRatio="none"
          >
            <path
              d="M 8 40 H 592 M 8 94 H 592 M 8 148 H 592"
              stroke="currentColor"
              strokeOpacity="0.2"
              vectorEffect="non-scaling-stroke"
            />
            {values.map(
              (value, index) =>
                value !== null && (
                  <rect
                    key={rows[index].start}
                    x={8 + step * index}
                    y={148 - (scale ? (value / scale) * 128 : 0) - 2}
                    width={step * 0.85}
                    height={(scale ? (value / scale) * 128 : 0) + 2}
                    rx={Math.min(3, step / 4)}
                    fill="currentColor"
                  >
                    <title>
                      {shortDate(rows[index].start)}:{' '}
                      {format(value, metric as Metric)}
                    </title>
                  </rect>
                ),
            )}
          </svg>
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>{shortDate(rows[0].start)}</span>
            <span>{shortDate(rows[rows.length - 1].end)} (exclusive)</span>
          </div>
        </figure>
      )}
    </div>
  )
}

function DetailedTable({
  rows,
  featureNames,
  period,
}: {
  rows: ReportRow[]
  featureNames: string[]
  period: string
}) {
  return (
    <div
      className="overflow-x-auto print:overflow-visible"
      tabIndex={0}
      role="region"
      aria-label={`${period} period data`}
    >
      <table className="w-full text-left text-xs">
        <caption className="p-3 text-left text-sm font-semibold">
          {period} period details (UTC)
        </caption>
        <thead className="bg-muted/50">
          <tr>
            <th scope="col" className="sticky left-0 bg-muted p-2 print:static">
              From
            </th>
            <th scope="col" className="p-2">
              Until (exclusive)
            </th>
            {metrics.map((metric) => (
              <th className="p-2" scope="col" key={metric}>
                {reportMetrics[metric]}
              </th>
            ))}
            {featureNames.map((feature) => (
              <th className="p-2" scope="col" key={feature}>
                {pretty(feature)} actions
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.start} className="border-t tabular-nums">
              <th
                scope="row"
                className="sticky left-0 whitespace-nowrap bg-card p-2 font-medium print:static"
              >
                {shortDate(row.start)}
              </th>
              <td className="p-2">{shortDate(row.end)}</td>
              {metrics.map((metric) => (
                <td key={metric} className="p-2">
                  {format(row[metric], metric)}
                </td>
              ))}
              {featureNames.map((feature) => (
                <td key={feature} className="p-2">
                  {format(
                    row.features === null ? null : (row.features[feature] ?? 0),
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function Reports() {
  const [fields, setFields] = useState({
    range: '30',
    from: '',
    to: '',
    group: 'week',
  })
  const [result, setResult] = useState<{
    report: Report
    params: string
    exportParams: string
  } | null>(null)
  const [working, setWorking] = useState('')
  const [error, setError] = useState('')
  const [series, setSeries] = useState('current')
  const params = `?${new URLSearchParams(fields)}`
  async function run(action: 'report' | 'csv' | 'pdf' | 'print') {
    setWorking(action)
    setError('')
    try {
      if (action === 'report') {
        const report = await ownerPost<Report>({ action }, params)
        const summary = report.rows.find(
          (row) => row.series === 'current' && row.summary,
        )
        if (!summary) throw new Error('Report is missing its date range.')
        const exportParams =
          '?' +
          new URLSearchParams({
            range: 'custom',
            from: shortDate(summary.start),
            to: shortDate(
              new Date(Date.parse(summary.end) - 86400000).toISOString(),
            ),
            group: report.group,
          })
        setResult({ report, params, exportParams })
        setSeries('current')
      } else if (action === 'print' && result) {
        await ownerPost({ action }, result.exportParams)
        window.print()
      } else if ((action === 'csv' || action === 'pdf') && result) {
        const fileType = action.toUpperCase()
        const response = await fetch(`${ownerEndpoint}${result.exportParams}`, {
          credentials: 'same-origin',
          ...ownerPostOptions({ action }),
        })
        if (!response.ok)
          throw new Error(
            (await response.json().catch(() => ({}))).error ||
              `${fileType} export is unavailable.`,
          )
        const url = URL.createObjectURL(await response.blob())
        const link = document.createElement('a')
        link.href = url
        link.download = `studysphere-report.${action}`
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 2000)
        toast.success(`${fileType} downloaded`)
      }
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setWorking('')
    }
  }
  const rows = result?.report.rows.filter((row) => !row.summary) ?? []
  const featureNames = [
    ...new Set(rows.flatMap((row) => Object.keys(row.features ?? {}))),
  ].sort()
  return (
    <div className="space-y-6">
      <div className="print:hidden">
        <Panel
          title="Build a report"
          description="Generate on demand. Select a custom range of up to 366 days, or use a preset."
        >
          <form
            className="flex flex-wrap items-end gap-3 p-5"
            onSubmit={(event) => {
              event.preventDefault()
              void run('report')
            }}
          >
            <div className="grid gap-1 text-xs">
              Date range
              <Select
                label="Report date range"
                value={fields.range}
                onChange={(range) => setFields({ ...fields, range })}
                options={[
                  ['7', 'Last 7 days'],
                  ['30', 'Last 30 days'],
                  ['90', 'Last 90 days'],
                  ['custom', 'Custom range'],
                ]}
              />
            </div>
            {fields.range === 'custom' && (
              <>
                <label className="grid gap-1 text-xs">
                  From (UTC)
                  <Input
                    type="date"
                    required
                    value={fields.from}
                    onChange={(event) =>
                      setFields({ ...fields, from: event.target.value })
                    }
                  />
                </label>
                <label className="grid gap-1 text-xs">
                  Through (UTC)
                  <Input
                    type="date"
                    min={fields.from || undefined}
                    required
                    value={fields.to}
                    onChange={(event) =>
                      setFields({ ...fields, to: event.target.value })
                    }
                  />
                </label>
              </>
            )}
            <div className="grid gap-1 text-xs">
              Group by
              <Select
                label="Report grouping"
                value={fields.group}
                onChange={(group) => setFields({ ...fields, group })}
                options={[
                  ['day', 'Daily'],
                  ['week', 'Weekly'],
                  ['month', 'Monthly'],
                ]}
              />
            </div>
            <Button disabled={!!working}>
              {working === 'report' ? 'Generating…' : 'Generate report'}
            </Button>
          </form>
          {error && (
            <p role="alert" className="px-5 pb-4 text-sm text-destructive">
              {error}
            </p>
          )}
          {result && (
            <div className="flex flex-wrap items-center gap-2 border-t px-5 py-3">
              <Button
                size="sm"
                variant="outline"
                disabled={!!working}
                onClick={() => void run('csv')}
              >
                <Download /> {working === 'csv' ? 'Preparing…' : 'Export CSV'}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!!working}
                onClick={() => void run('pdf')}
              >
                <Download /> {working === 'pdf' ? 'Preparing…' : 'Download PDF'}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!!working}
                onClick={() => void run('print')}
              >
                <Printer /> Print / Save as PDF
              </Button>
              <span className="text-xs text-muted-foreground">
                {result.params !== params
                  ? 'Filters changed. Generate a new report to apply them.'
                  : 'Downloads use fresh data for this range. Printing uses the report shown.'}
              </span>
            </div>
          )}
        </Panel>
      </div>
      {working === 'report' && (
        <div role="status" className="space-y-3 print:hidden">
          <span className="sr-only">Generating report</span>
          <Skeleton className="h-32" />
          <Skeleton className="h-24" />
        </div>
      )}
      {!result && !working && (
        <Panel title="Report results">
          <Empty text="Choose a date range and generate a report to see measured trends and comparisons." />
        </Panel>
      )}
      {result && (
        <article className="owner-print-report space-y-5">
          <header>
            <h2 className="text-xl font-semibold">
              StudySphere analytics report
            </h2>
            <p className="text-sm text-muted-foreground">
              {pretty(result.report.group)} buckets · Telemetry retention
              cutoff: {shortDate(result.report.retainedSince)} (UTC)
            </p>
          </header>
          <Panel
            title="Period comparison"
            description="Whole-period totals and measurements; missing values are shown as dashes."
          >
            <Comparison report={result.report} />
          </Panel>
          <div className="space-y-3 print:hidden">
            <Select
              label="Trend period"
              value={series}
              options={[
                ['current', 'Current period'],
                ['previous', 'Comparison period'],
              ]}
              onChange={setSeries}
            />
            <Panel title="Trend explorer">
              <Trends
                key={result.params}
                rows={rows.filter((row) => row.series === series)}
                options={featureNames}
              />
            </Panel>
            <Panel
              title="Data table"
              description="Scroll to see all metrics. The start date stays visible."
            >
              <DetailedTable
                rows={rows.filter((row) => row.series === series)}
                featureNames={featureNames}
                period={series === 'current' ? 'Current' : 'Previous'}
              />
            </Panel>
          </div>
          <div className="hidden print:block">
            <DetailedTable
              rows={rows.filter((row) => row.series === 'current')}
              featureNames={featureNames}
              period="Current"
            />
            <DetailedTable
              rows={rows.filter((row) => row.series === 'previous')}
              featureNames={featureNames}
              period="Previous"
            />
          </div>
          <ul className="list-disc space-y-1 rounded-xl border p-4 pl-8 text-xs text-muted-foreground">
            {reportNotes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </article>
      )}
    </div>
  )
}
