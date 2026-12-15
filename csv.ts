/**
 * CSV in and out (structure only). Reading is the Contacts module's RFC 4180 parser (ee-mod-contacts
 * import.ts `parseCsv`, the same rules): quotes, doubled quotes, line breaks inside quotes, the
 * separator the person picks, empty lines skipped. What a column means is the person's choice (a
 * mapping column → attribute slug in crm.import_csv), never guessed from the header's words.
 *
 * Writing quotes a field when it holds the separator, a quote, a line break or leading/trailing space,
 * and neutralises spreadsheet formulas (a field starting with = + - @ or a tab/CR gets a leading ', a plain
 * negative number excepted).
 */

export const CSV_SEPARATORS = [',', ';', '\t'] as const
export type CsvSeparator = (typeof CSV_SEPARATORS)[number]

/** RFC 4180 rows (quotes, doubled quotes, line breaks inside quotes); empty lines are skipped. */
export function parseCsv(file: string, separator: CsvSeparator): string[][] {
  const s = file.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let i = 0
  const endRow = () => {
    row.push(field)
    if (!(row.length === 1 && row[0] === '')) rows.push(row)
    row = []
    field = ''
  }
  while (i < s.length) {
    const ch = s[i]!
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        field += '"'
        i += 2
        continue
      }
      if (ch === '"') quoted = false
      else field += ch
      i++
      continue
    }
    if (ch === '"' && field === '') quoted = true
    else if (ch === separator) {
      row.push(field)
      field = ''
    } else if (ch === '\r' || ch === '\n') {
      endRow()
      if (ch === '\r' && s[i + 1] === '\n') i++
    } else field += ch
    i++
  }
  if (quoted) throw new Error('A quote (") is opened and never closed.')
  if (field !== '' || row.length > 0) endRow()
  return rows
}

/** The number of columns: the widest row. */
export const columnCount = (rows: readonly string[][]) => rows.reduce((n, r) => Math.max(n, r.length), 0)

const FORMULA = /^[=+\-@\t\r]/
const NUMBER = /^-?\d+(\.\d+)?$/

export function csvField(value: string, separator: CsvSeparator = ','): string {
  const safe = FORMULA.test(value) && !NUMBER.test(value) ? `'${value}` : value
  return safe.includes(separator) || /["\r\n]/.test(safe) || safe !== safe.trim() ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** Rows as CSV text (CRLF line ends, as RFC 4180). */
export function toCsv(rows: readonly (readonly string[])[], separator: CsvSeparator = ','): string {
  return rows.map((r) => r.map((f) => csvField(f, separator)).join(separator)).join('\r\n') + (rows.length ? '\r\n' : '')
}
