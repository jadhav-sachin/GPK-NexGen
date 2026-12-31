#!/usr/bin/env node
/**
 * Reconstructs a standalone, runnable Nivaran OS monorepo workspace from the
 * four submitted directories (Frontend/, Backend/, Database/, Other_Files/).
 *
 * Uses Node.js built-in modules only. Never modifies submitted source files.
 * Works on Windows and Linux. Supports safe repeat execution.
 */
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const MARKER_FILE = '.nivaran-workspace.json'
const MARKER_GENERATOR = 'nivaran-os-setup'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const SOURCE_ROOT = path.resolve(SCRIPT_DIR, '..')

const DIRECTORY_MAPPINGS = [
  { from: 'Frontend', to: path.join('apps', 'web') },
  { from: 'Backend', to: path.join('apps', 'api') },
  { from: 'Database', to: 'supabase' },
  { from: path.join('Other_Files', 'contracts'), to: path.join('packages', 'contracts') },
  { from: path.join('Other_Files', 'scripts'), to: 'scripts' },
  { from: path.join('Other_Files', 'tests'), to: 'tests' },
  { from: path.join('Other_Files', 'data'), to: 'data' },
]

const ROOT_CONFIG_FILES = [
  '.env.example',
  '.gitignore',
  '.npmrc',
  '.nvmrc',
  'eslint.config.js',
  'package.json',
  'package-lock.json',
  'playwright.config.ts',
  'tsconfig.base.json',
  'tsconfig.json',
  'tsconfig.tests.json',
  'vercel.json',
  'vitest.config.ts',
]

const EXCLUDED_DIRS = new Set([
  'node_modules',
  '.git',
  '.local',
  'dist',
  '.vite',
  '.vite-temp',
  'coverage',
  'playwright-report',
  'test-results',
  'blob-report',
  '.temp',
  '.branches',
  '.vercel',
])

const EXCLUDED_FILE_PATTERNS = [
  /\.tsbuildinfo$/i,
  /\.eslintcache$/i,
  /\.log$/i,
  /^npm-debug\.log/i,
  /^\.env$/i,
  /^\.env\.(?!example$).+/i,
  /^\.env-.+/i,
  /^\.env~$/i,
  /\.credentials\.json$/i,
  /\.(pem|crt|key|p12|pfx)$/i,
  /^\.DS_Store$/i,
  /^Thumbs\.db$/i,
  /\.sw[po]$/i,
]

function isExcludedFile(fileName) {
  return EXCLUDED_FILE_PATTERNS.some((pattern) => pattern.test(fileName))
}

function isSubPath(parentDir, childDir) {
  const relative = path.relative(parentDir, childDir)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

function printUsage() {
  console.log(`Usage: node Other_Files/setup.mjs [target-dir] [--dry-run] [--help]

Reconstructs an independent runnable Nivaran OS monorepo workspace from:
  Frontend/              -> <target>/apps/web
  Backend/               -> <target>/apps/api
  Database/              -> <target>/supabase
  Other_Files/contracts/ -> <target>/packages/contracts
  Other_Files/scripts/   -> <target>/scripts
  Other_Files/tests/     -> <target>/tests
  Other_Files/data/      -> <target>/data
  Other_Files/<configs>  -> <target>/<configs>

Options:
  target-dir   Destination workspace directory (default: ../nivaran-workspace)
  --dry-run    Validate inputs and print what would be copied without writing files
  --help, -h   Show this help message`)
}

function parseArgs(argv) {
  let dryRun = false
  let targetArg = null

  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      printUsage()
      process.exit(0)
    }
    if (arg === '--dry-run') {
      dryRun = true
      continue
    }
    if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`)
    }
    if (targetArg !== null) {
      throw new Error(`Unexpected extra argument: ${arg}`)
    }
    targetArg = arg
  }

  const defaultTarget = path.resolve(SOURCE_ROOT, '..', 'nivaran-workspace')
  const targetRoot = path.resolve(targetArg ?? defaultTarget)
  return { dryRun, targetRoot }
}

function validateSourceStructure() {
  for (const { from } of DIRECTORY_MAPPINGS) {
    const absPath = path.join(SOURCE_ROOT, from)
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isDirectory()) {
      throw new Error(`Missing required source directory: ${from}`)
    }
  }

  const otherFilesDir = path.join(SOURCE_ROOT, 'Other_Files')
  for (const file of ROOT_CONFIG_FILES) {
    const absPath = path.join(otherFilesDir, file)
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
      throw new Error(`Missing required configuration file: Other_Files/${file}`)
    }
  }
}

function validateTargetSafety(targetRoot) {
  if (isSubPath(SOURCE_ROOT, targetRoot)) {
    throw new Error(
      `Refusing to create workspace inside or at the submitted source directory: ${targetRoot}`,
    )
  }
  if (isSubPath(targetRoot, SOURCE_ROOT)) {
    throw new Error(
      `Refusing to use a parent directory of the submitted source directory as target: ${targetRoot}`,
    )
  }

  if (!fs.existsSync(targetRoot)) {
    return 'create'
  }

  const stat = fs.statSync(targetRoot)
  if (!stat.isDirectory()) {
    throw new Error(`Target path exists and is not a directory: ${targetRoot}`)
  }

  const entries = fs.readdirSync(targetRoot)
  if (entries.length === 0) {
    return 'create'
  }

  const markerPath = path.join(targetRoot, MARKER_FILE)
  if (!fs.existsSync(markerPath)) {
    throw new Error(
      `Refusing to overwrite existing unrelated non-empty directory: ${targetRoot}\n` +
        `Choose a new or empty directory, or an existing workspace previously created by this script.`,
    )
  }

  let marker
  try {
    marker = JSON.parse(fs.readFileSync(markerPath, 'utf8'))
  } catch {
    throw new Error(`Target directory has an unreadable ${MARKER_FILE}; refusing to overwrite.`)
  }

  if (marker?.generator !== MARKER_GENERATOR) {
    throw new Error(`Target directory ${MARKER_FILE} does not match ${MARKER_GENERATOR}; refusing to overwrite.`)
  }

  return 'update'
}

function copyDirectoryTree(srcDir, dstDir, stats, dryRun) {
  if (!dryRun) {
    fs.mkdirSync(dstDir, { recursive: true })
  }

  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name)
    const dstPath = path.join(dstDir, entry.name)

    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) {
        stats.skippedDirs++
        continue
      }
      copyDirectoryTree(srcPath, dstPath, stats, dryRun)
    } else if (entry.isFile()) {
      if (isExcludedFile(entry.name)) {
        stats.skippedFiles++
        continue
      }
      if (!dryRun) {
        fs.copyFileSync(srcPath, dstPath)
      }
      stats.copiedFiles++
    }
  }
}

function copyRootConfigFiles(targetRoot, stats, dryRun) {
  const otherFilesDir = path.join(SOURCE_ROOT, 'Other_Files')
  for (const fileName of ROOT_CONFIG_FILES) {
    if (isExcludedFile(fileName)) {
      stats.skippedFiles++
      continue
    }
    const srcPath = path.join(otherFilesDir, fileName)
    const dstPath = path.join(targetRoot, fileName)
    if (!dryRun) {
      fs.copyFileSync(srcPath, dstPath)
    }
    stats.copiedFiles++
  }
}

function writeMarker(targetRoot, dryRun) {
  if (dryRun) return
  const marker = {
    generator: MARKER_GENERATOR,
    version: 1,
    reconstructedAt: new Date().toISOString(),
    sourceDirectories: ['Frontend', 'Backend', 'Database', 'Other_Files'],
  }
  fs.writeFileSync(path.join(targetRoot, MARKER_FILE), `${JSON.stringify(marker, null, 2)}\n`, 'utf8')
}

function printNextSteps(targetRoot) {
  console.log('\nNext steps (run inside the reconstructed workspace):')
  console.log(`  cd "${targetRoot}"`)
  console.log('  npm ci')
  console.log('  npm run build')
  console.log('  npm run typecheck')
  console.log('  npm run lint')
  console.log('  npm test')
  console.log('  npm run dev')
  console.log('\nNote: On Windows with restricted PowerShell execution policy, use npm.cmd / npx.cmd.')
  console.log('Copy .env.example to .env before starting API or database commands.')
}

function main() {
  const { dryRun, targetRoot } = parseArgs(process.argv.slice(2))
  validateSourceStructure()
  const mode = validateTargetSafety(targetRoot)

  const stats = { copiedFiles: 0, skippedFiles: 0, skippedDirs: 0 }

  if (!dryRun) {
    fs.mkdirSync(targetRoot, { recursive: true })
  }

  for (const { from, to } of DIRECTORY_MAPPINGS) {
    copyDirectoryTree(path.join(SOURCE_ROOT, from), path.join(targetRoot, to), stats, dryRun)
  }
  copyRootConfigFiles(targetRoot, stats, dryRun)
  writeMarker(targetRoot, dryRun)

  const verb = dryRun ? 'Would copy' : mode === 'update' ? 'Updated' : 'Copied'
  console.log(`${verb} ${stats.copiedFiles} files into: ${targetRoot}`)
  if (stats.skippedDirs > 0 || stats.skippedFiles > 0) {
    console.log(`Skipped ${stats.skippedDirs} excluded directories and ${stats.skippedFiles} excluded files.`)
  }
  if (!dryRun) {
    printNextSteps(targetRoot)
  }
}

try {
  main()
} catch (error) {
  console.error(`Setup failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
