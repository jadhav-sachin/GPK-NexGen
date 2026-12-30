import { execFileSync } from 'node:child_process'
import console from 'node:console'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import process from 'node:process'

const manifestPath = '.github/main-excluded-paths.txt'
const keptDocs = ['README.md', 'docs/architecture.md', 'docs/requirements.md', 'docs/source-audit.md']
const requiredFiles = ['vercel.json', '.github/main-excluded-paths.txt']

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim()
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

function isExcluded(trackedPath, excluded) {
  return excluded.some(entry =>
    entry.endsWith('/')
      ? trackedPath.startsWith(entry)
      : trackedPath === entry,
  )
}

function validateVercelConfig(file) {
  const errors = []
  let config
  try {
    config = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    return [`vercel.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`]
  }
  if (!Array.isArray(config.rewrites) || config.rewrites.length < 2) {
    errors.push('vercel.json must define API proxy and SPA fallback rewrites.')
    return errors
  }
  const hasApiProxy = config.rewrites.some(
    rule =>
      rule?.source === '/api/:path*' &&
      typeof rule?.destination === 'string' &&
      rule.destination.startsWith('https://') &&
      rule.destination.endsWith('/api/:path*'),
  )
  if (!hasApiProxy) {
    errors.push('vercel.json is missing the HTTPS /api/:path* rewrite rule.')
  }
  const hasSpaFallback = config.rewrites.some(
    rule =>
      typeof rule?.source === 'string' &&
      rule?.destination === '/index.html',
  )
  if (!hasSpaFallback) {
    errors.push('vercel.json is missing the SPA fallback rewrite to /index.html.')
  }
  return errors
}

function findBrokenDocLinks(files, trackedSet) {
  const broken = []
  const linkPattern = /\[[^\]]*\]\(([^)#]+)(?:#[^)]*)?\)/g
  for (const doc of files) {
    if (!existsSync(doc)) continue
    const text = readFileSync(doc, 'utf8')
    let match
    while ((match = linkPattern.exec(text)) !== null) {
      const target = match[1].trim()
      if (!target || /^(https?:|mailto:|tel:)/.test(target)) continue
      const resolved = relative(process.cwd(), resolve(dirname(doc), target)).replace(/\\/g, '/')
      if (!trackedSet.has(resolved) && !existsSync(resolved)) {
        const line = text.slice(0, match.index).split(/\r?\n/).length
        broken.push(`${doc}:${line} -> ${target} (resolved: ${resolved})`)
      }
    }
  }
  return broken
}

function main() {
  const root = git(['rev-parse', '--show-toplevel'])
  process.chdir(root)

  const excluded = loadExcludedPaths(manifestPath)
  const tracked = git(['ls-files']).split(/\r?\n/).filter(Boolean)
  const trackedSet = new Set(tracked)
  const failures = []

  const forbiddenTracked = tracked.filter(file => isExcluded(file, excluded))
  if (forbiddenTracked.length > 0) {
    failures.push(
      `Excluded integration-only files are tracked on this branch (${forbiddenTracked.length}):\n` +
        forbiddenTracked.map(file => `  - ${file}`).join('\n'),
    )
  }

  for (const file of requiredFiles) {
    if (!trackedSet.has(file)) {
      failures.push(`Required release file is not tracked: ${file}`)
    }
  }

  if (existsSync('vercel.json')) {
    failures.push(...validateVercelConfig('vercel.json'))
  }

  const brokenLinks = findBrokenDocLinks(keptDocs, trackedSet)
  if (brokenLinks.length > 0) {
    failures.push(
      `Broken relative markdown links in main documentation (${brokenLinks.length}):\n` +
        brokenLinks.map(entry => `  - ${entry}`).join('\n'),
    )
  }

  if (failures.length > 0) {
    console.error('Release policy check FAILED:\n')
    for (const failure of failures) {
      console.error(`- ${failure}`)
    }
    process.exitCode = 1
    return
  }

  console.log(
    `Release policy check PASSED: ${excluded.length} exclusion entries checked across ${tracked.length} tracked files; required config and kept-doc links verified.`,
  )
}

main()
