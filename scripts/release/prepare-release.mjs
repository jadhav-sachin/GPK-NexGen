import { execFileSync } from 'node:child_process'
import console from 'node:console'
import { existsSync, readFileSync } from 'node:fs'
import process from 'node:process'

const manifestPath = '.github/main-excluded-paths.txt'
const dryRun = process.argv.includes('--dry-run')

function git(args, inherit = false) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  })?.trim() ?? ''
}

function loadExcludedPaths(file) {
  if (!existsSync(file)) {
    throw new Error(`Missing release exclusion manifest: ${file}`)
  }
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line.length > 0 && !line.startsWith('#'))
    .map(line => line.replace(/\\/g, '/').replace(/^\.\//, ''))
}

function main() {
  const root = git(['rev-parse', '--show-toplevel'])
  process.chdir(root)

  const branch = git(['branch', '--show-current'])
  if (!branch.startsWith('release/')) {
    throw new Error(
      `Refusing to run on branch "${branch || '(detached)'}". Cut a release/* branch from integration first.`,
    )
  }

  const dirty = git(['status', '--porcelain'])
  if (dirty.length > 0) {
    throw new Error('Working tree is not clean. Commit or stash changes before preparing a release.')
  }

  if (!existsSync('vercel.json')) {
    throw new Error('Missing required vercel.json deployment configuration.')
  }

  const excluded = loadExcludedPaths(manifestPath)
  const tracked = git(['ls-files']).split(/\r?\n/).filter(Boolean)
  const toRemove = tracked.filter(file =>
    excluded.some(entry => (entry.endsWith('/') ? file.startsWith(entry) : file === entry)),
  )

  if (toRemove.length === 0) {
    console.log('No integration-only files are currently tracked on this branch.')
  } else if (dryRun) {
    console.log(`[dry-run] Would remove ${toRemove.length} integration-only tracked file(s):`)
    for (const file of toRemove) {
      console.log(`  - ${file}`)
    }
    return
  } else {
    console.log(`Removing ${toRemove.length} integration-only tracked file(s) from ${branch}...`)
    git(['rm', '-rf', '--ignore-unmatch', '--', ...excluded], true)
  }

  if (dryRun) return

  execFileSync(process.execPath, ['scripts/release/check-policy.mjs'], { stdio: 'inherit' })
  console.log('\nRelease branch prepared. Next steps:')
  console.log('  1. git diff --cached --stat')
  console.log('  2. git commit -m "chore(release): prepare <version> release"')
  console.log('  3. Run lint, typecheck, test, build, and test:e2e')
  console.log('  4. Push branch and open a PR into main')
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
