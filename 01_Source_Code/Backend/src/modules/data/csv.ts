export class ImportError extends Error {}

// RFC-style CSV records. Unquoted empty fields represent SQL null, quoted "" is text.
export function csvRecords(input: string, filename: string): (string | null)[][] {
  const rows: (string | null)[][] = []
  let row: (string | null)[] = []
  let position = 0
  function fail(): never {
    throw new ImportError(`${filename} record ${rows.length + 1}: malformed CSV`)
  }
  while (position < input.length) {
    const quoted = input[position] === '"'
    let value = ''
    if (quoted) {
      position++
      for (;;) {
        const end = input.indexOf('"', position)
        if (end < 0) fail()
        value += input.slice(position, end)
        position = end + 1
        if (input[position] !== '"') break
        value += '"'
        position++
      }
    } else {
      const start = position
      while (position < input.length && !',\r\n'.includes(input[position]!)) {
        if (input[position] === '"') fail()
        position++
      }
      value = input.slice(start, position)
    }
    if (value.includes('\0')) fail()
    row.push(value === '' && !quoted ? null : value)
    const separator = input[position++]
    if (separator === ',') {
      if (position === input.length) {
        row.push(null)
        rows.push(row)
      }
      continue
    }
    if (separator === '\r' && input[position] === '\n') position++
    else if (separator !== undefined && separator !== '\r' && separator !== '\n') fail()
    rows.push(row)
    row = []
  }
  return rows
}
