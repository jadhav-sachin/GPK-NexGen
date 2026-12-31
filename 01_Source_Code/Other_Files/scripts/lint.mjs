import { ESLint } from 'eslint'
import process from 'node:process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const sourceRoot = resolve(scriptDirectory, '..', '..')
const eslint = new ESLint({
  cwd: sourceRoot,
  overrideConfigFile: resolve(scriptDirectory, '..', 'eslint.config.js'),
})
const results = await eslint.lintFiles([
  'Backend',
  'Frontend',
  'Other_Files/scripts',
  'Other_Files/tests',
])
const formatter = await eslint.loadFormatter('stylish')
const output = formatter.format(results)
if (output) process.stdout.write(output)
if (results.some(result => result.errorCount > 0 || result.warningCount > 0)) process.exitCode = 1