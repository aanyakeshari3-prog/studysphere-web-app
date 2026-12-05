import {
  reportMetrics,
  reportNotes,
  type Metric,
  type Report,
  type ReportRow,
} from '../../src/lib/phase-three'

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 })
const money = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 6,
})
const value = (amount?: number | null, metric?: Metric) =>
  amount == null
    ? 'N/A'
    : (metric === 'estimated_usd' ? money : number).format(amount)
const metrics = Object.keys(reportMetrics) as Metric[]
const trendMetrics = ['api_errors', 'errors', 'api_p95_ms'] as const
const date = (input: string) => new Date(input).toISOString().slice(0, 10)
const period = (row?: ReportRow) =>
  row ? `${date(row.start)} to ${date(row.end)}` : 'Unavailable'
const pdfText = (text: string) =>
  text.replace(/[^\x20-\x7e]/g, '?').replace(/[\\()]/g, '\\$&')

export function reportPdf(report: Report, generatedAt = new Date()) {
  const pages: string[] = []
  let lines: string[] = []
  let top = 0
  const current = report.rows.find(
    (row) => row.summary && row.series === 'current',
  )
  const previous = report.rows.find(
    (row) => row.summary && row.series === 'previous',
  )

  function text(label: string, left: number, size = 10, bold = false) {
    lines.push(
      `BT /${bold ? 'F2' : 'F1'} ${size} Tf 1 0 0 1 ${left} ${top} Tm (${pdfText(label)}) Tj ET`,
    )
  }

  function page() {
    if (lines.length) pages.push(lines.join('\n'))
    lines = ['0.12 0.16 0.23 rg']
    top = 746
    text('StudySphere analytics report', 44, 22, true)
    top -= 21
    text(`Selected range: ${period(current)} (UTC, end exclusive)`, 44)
    top -= 15
    text(
      `Generated: ${generatedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
      44,
    )
    top -= 15
    text(`Comparison: ${period(previous)} (UTC, end exclusive)`, 44)
    top -= 30
  }

  function rule() {
    lines.push(`0.82 0.85 0.89 RG 44 ${top + 12} m 568 ${top + 12} l S`)
  }

  function table(
    title: string,
    headers: string[],
    rows: string[][],
    columns: number[],
  ) {
    function heading(label: string) {
      text(label, 44, 13, true)
      top -= 22
      headers.forEach((header, index) => text(header, columns[index], 9, true))
      top -= 18
    }
    if (top < 100 + rows.length * 17) page()
    heading(title)
    for (const row of rows) {
      if (top < 60) {
        page()
        heading(`${title} (continued)`)
      }
      rule()
      row.forEach((cell, index) => text(cell, columns[index]))
      top -= 17
    }
    top -= 16
  }

  page()
  const compareColumns = [44, 320, 444]
  const compareHeaders = ['Metric', 'Current period', 'Previous period']
  table(
    'Period comparison',
    compareHeaders,
    metrics.map((metric) => [
      reportMetrics[metric],
      value(current?.[metric], metric),
      value(previous?.[metric], metric),
    ]),
    compareColumns,
  )

  const features = [
    ...new Set([
      ...Object.keys(current?.features ?? {}),
      ...Object.keys(previous?.features ?? {}),
    ]),
  ].sort()
  table(
    'Feature usage: recorded successful actions',
    ['Feature', ...compareHeaders.slice(1)],
    features.length
      ? features.map((feature) => [
          feature,
          value(current?.features ? (current.features[feature] ?? 0) : null),
          value(previous?.features ? (previous.features[feature] ?? 0) : null),
        ])
      : [
          [
            'No feature actions recorded',
            value(current?.features ? 0 : null),
            value(previous?.features ? 0 : null),
          ],
        ],
    compareColumns,
  )

  for (const series of ['current', 'previous'] as const) {
    const buckets = report.rows
      .filter((row) => !row.summary && row.series === series)
      .sort(
        (first, second) => Date.parse(first.start) - Date.parse(second.start),
      )
    table(
      `Error and performance trends: ${series} period`,
      ['Metric', 'First', 'Last', 'Low', 'High'],
      trendMetrics.map((metric) => {
        const measured = buckets.flatMap((row) =>
          row[metric] == null ? [] : [row[metric]],
        )
        return [
          reportMetrics[metric],
          value(measured[0]),
          value(measured.at(-1)),
          value(measured.length ? Math.min(...measured) : null),
          value(measured.length ? Math.max(...measured) : null),
        ]
      }),
      [44, 260, 336, 412, 488],
    )
  }

  const notes = [
    `Trends summarize ${report.group} buckets with measurements. First and last refer to the earliest and latest measured buckets. N/A means unavailable; zero is not missing.`,
    `Telemetry retention cutoff: ${date(report.retainedSince)} UTC.`,
    ...reportNotes.map((note) =>
      note.replace(
        'missing measurements are blank',
        'missing measurements are shown as N/A',
      ),
    ),
  ].map((note) => note.match(/.{1,94}(?:\s|$)/g) ?? [])
  if (
    top <
    80 + notes.reduce((height, note) => height + note.length * 14 + 5, 0)
  )
    page()
  text('Reading this report', 44, 13, true)
  top -= 20
  for (const note of notes) {
    for (const line of note) {
      text(line.trim(), 44)
      top -= 14
    }
    top -= 5
  }
  pages.push(lines.join('\n'))

  const pageIds = pages.map((_, index) => 5 + index * 2)
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
  ]
  pages.forEach((body, index) => {
    const content = `${body}\nBT /F1 9 Tf 44 32 Td (Page ${index + 1} of ${pages.length}) Tj ET\n`
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageIds[index] + 1} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}endstream`,
    )
  })
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const offset = pdf.length
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  pdf += offsets
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join('')
  return `${pdf}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
}
