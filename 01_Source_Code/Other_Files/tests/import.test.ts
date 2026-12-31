import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { csvRecords } from '../../Backend/src/modules/data/csv.js'
import { readPack } from '../../Backend/src/modules/data/pack.js'
import { unwrapSingleTransaction } from '../scripts/import/database.js'
import { filenames, suppliedDirectory, writeTestPack } from './import-fixtures.js'

it('validates the supplied pack and hashes the original bytes', async () => {
  const { files } = await readPack(fileURLToPath(suppliedDirectory))
  expect(files.map(file => [file.filename, file.rows.length, file.ids.size])).toEqual([
    [filenames[0], 20, 20], [filenames[1], 30, 30], [filenames[2], 800, 800],
  ])
  for (const file of files) {
    const bytes = await readFile(new URL(file.filename, suppliedDirectory))
    expect(file.sha256).toBe(createHash('sha256').update(bytes).digest('hex'))
  }
})

it('preserves quoted commas, escaped quotes, embedded line endings, nulls and empty strings', () => {
  expect(csvRecords('a,b,c\r\n"  a,""b""\r\nc  ",,""\r\nx,y,', 'test')).toEqual([
    ['a', 'b', 'c'], ['  a,"b"\r\nc  ', null, ''], ['x', 'y', null],
  ])
})

it.each(['a"b', '"unclosed', '"closed"text', 'a\0b'])('rejects malformed CSV with a safe record number (%#)', value => {
  expect(() => csvRecords('header\n' + value, 'test')).toThrow('test record 2: malformed CSV')
})

it.each([
  [0, 'department_name,', 'extra_header,', 'record 1'],
  [0, 'department_name,', 'department_id,', 'record 1'],
  [0, ',"test only"', '', 'field count'],
  [0, '"False"', '"0"', 'is_real_contact: invalid flag'],
  [1, '"test-dep"', '"missing"', 'responsible_department_id: missing referenced ID'],
  [1, '"True"', '', 'identity_hiding: required value'],
  [1, '"7"', '"-1"', 'sla_days: invalid days'],
  [1, '"HIGH"', '"unrecognized"', 'default_priority: invalid priority'],
  [2, '"test-cat"', '"missing"', 'category_id: missing referenced ID'],
  [2, '"test-dep"', '"missing"', 'department_id: missing referenced ID'],
  [2, '"2024-02-29"', '"2023-02-29"', 'submission_date: invalid date'],
  [2, '"2024-02-29",,', '"2024-02-29","2024-02-28",', 'resolution_date: precedes submission'],
] as const)('rejects invalid replacement (%#)', async (file, before, after, diagnostic) => {
  const dir = await mkdtemp(join(tmpdir(), 'nivaran-t03-'))
  try {
    await writeTestPack(dir)
    const path = join(dir, filenames[file])
    const original = await readFile(path, 'utf8')
    expect(original).toContain(before)
    await writeFile(path, original.replace(before, after))
    await expect(readPack(dir)).rejects.toThrow(diagnostic)
  } finally {
    await rm(dir, { recursive: true })
  }
})

it('accepts reordered headers, rejects duplicate IDs and invalid UTF-8', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nivaran-t03-'))
  try {
    await writeTestPack(dir)
    const path = join(dir, filenames[0])
    const original = await readFile(path, 'utf8')
    const reordered = original.replace('department_id,department_name', 'department_name,department_id')
      .replace('"test-dep","Test desk"', '"Test desk","test-dep"')
    await writeFile(path, '\uFEFF' + reordered)
    expect((await readPack(dir)).files[0]!.rows[0]!.department_id).toBe('test-dep')
    await writeFile(path, reordered + reordered.slice(reordered.indexOf('\n') + 1))
    await expect(readPack(dir)).rejects.toThrow('record 3 department_id: duplicate ID')
    await writeFile(path, Buffer.from([0xff]))
    await expect(readPack(dir)).rejects.toThrow('invalid UTF-8')
  } finally {
    await rm(dir, { recursive: true })
  }
})

it('D5: unwraps migration transactions safely with leading comments and tagged dollar quotes', () => {
  const sql = `-- leading comment\n/* block comment */\nBEGIN;\nCREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $fn$\nBEGIN\n  RAISE NOTICE '$$ nested $$';\nEND;\n$fn$;\nCOMMIT;\n-- trailing comment`
  const unwrapped = unwrapSingleTransaction(sql, 'test.sql')
  expect(unwrapped).toContain('CREATE FUNCTION f()')
  expect(unwrapped).not.toMatch(/^BEGIN\s*;/i)
  expect(unwrapped).not.toMatch(/COMMIT\s*;?$/i)

  expect(() => unwrapSingleTransaction('BEGIN;\nSELECT 1;\nBEGIN;\nSELECT 2;\nCOMMIT;', 'nested.sql'))
    .toThrow('nested transaction')
  expect(() => unwrapSingleTransaction('BEGIN;\nSELECT 1;', 'unmatched.sql'))
    .toThrow('unmatched BEGIN/COMMIT')
})
