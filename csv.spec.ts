import { describe, expect, it } from 'vitest'
import { csvField, parseCsv, toCsv } from './csv'

describe('csv', () => {
  it('reads RFC 4180: quotes, doubled quotes, line breaks inside quotes, a BOM, empty lines', () => {
    const file = '\uFEFFname;email\r\n"Lovelace; Ada";ada@acme.com\r\n\r\n"Say ""hi""\nthere";b@x.de\n'
    expect(parseCsv(file, ';')).toEqual([['name', 'email'], ['Lovelace; Ada', 'ada@acme.com'], ['Say "hi"\nthere', 'b@x.de']])
    expect(() => parseCsv('"open', ',')).toThrow(/never closed/)
  })

  it('writes what it reads back, quoting where needed and neutralising formulas (numbers stay numbers)', () => {
    const rows = [['id', 'name', 'note'], ['1', 'A, B', 'line\nbreak'], ['2', '=SUM(A1)', '-5'], ['3', ' padded', '"q"']]
    const text = toCsv(rows)
    expect(text.endsWith('\r\n')).toBe(true)
    expect(parseCsv(text, ',')).toEqual([['id', 'name', 'note'], ['1', 'A, B', 'line\nbreak'], ['2', "'=SUM(A1)", '-5'], ['3', ' padded', '"q"']])
    expect(csvField('@cmd')).toBe("'@cmd")
    expect(csvField('a\tb', '\t')).toBe('"a\tb"')
  })
})
