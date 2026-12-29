import { execFileSync, spawnSync } from 'node:child_process'
import console from 'node:console'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

const manifestPath = '.github/main-excluded-paths.txt'

function parseArgs(argv) {
  const options = {
    dryRun: false,
    from: 'integration',
    to: 'main',
    message: '',
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry-run') {
      options.dryRun = true
    } else if (arg === '--from' && argv[i + 1]) {
      options.from = argv[++i]
    } else if (arg === '--to' && argv[i + 1]) {
      options.to = argv[++i]
    } else if (arg === '--message' && argv[i + 1]) {
      options.message = argv[++i]
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: npm run release -- [--dry-run] [--from <ref>] [--to <branch>] [--message <msg>]\n' +
          'Merges <from> (default: integration) into <to> (default: main) in an isolated temporary\n' +
          'worktree, removes excluded integration-only paths, validates release policy, and commits\n' +
          'locally without pushing.',
      )
      process.exit(0)
    } else {
      throw new Error(`Unknown or incomplete option: ${arg}`)
    }
  }
  if (!options.message) {
    options.message = `chore(release): merge ${options.from} into ${options.to} (excluding integration-only docs)`
  }
  return options
}

function git(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function gitRaw(args, cwd) {
  return spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function parseManifestText(text) {
  return text
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line.length > 0 && !line.startsWith('#'))
    .map(line => line.replace(/\\/g, '/').replace(/^\.\//, ''))
}

function loadExcludedUnion(root, refs, worktree) {
  const entries = new Set()
  for (const ref of refs) {
    const shown = gitRaw(['show', `${ref}:${manifestPath}`], root)
    if (shown.status === 0) {
      for (const entry of parseManifestText(shown.stdout)) entries.add(entry)
    }
  }
  const mergedManifest = join(worktree, manifestPath)
  if (existsSync(mergedManifest)) {
    for (const entry of parseManifestText(readFileSync(mergedManifest, 'utf8'))) {
      entries.add(entry)
    }
  }
  if (entries.size === 0) {
    throw new Error(`Missing or empty release exclusion manifest: ${manifestPath}`)
  }
  return [...entries]
}

function isExcluded(filePath, excluded) {
  const normalized = filePath.replace(/\\/g, '/')
  return excluded.some(entry =>
    entry.endsWith('/')
      ? normalized.startsWith(entry)
      : normalized === entry,
  )
}

function ensureRefExists(root, ref, label) {
  const check = gitRaw(['rev-parse', '--verify', '--quiet', ref], root)
  if (check.status !== 0) {
    throw new Error(`Missing ${label} ref: ${ref}`)
  }
  return check.stdout.trim()
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  const root = git(['rev-parse', '--show-toplevel'])

  if (git(['status', '--porcelain'], root).length > 0) {
    throw new Error('Working tree is not clean. Commit or stash changes before running release.')
  }

  const fromSha = ensureRefExists(root, options.from, 'source')
  const toBranchRef = `refs/heads/${options.to}`
  const toSha = ensureRefExists(root, toBranchRef, 'target branch')

  if (options.from === options.to || fromSha === toSha) {
    console.log(`Already up to date: nothing to release from ${options.from} to ${options.to}.`)
    return
  }

  const aheadCount = Number(git(['rev-list', '--count', `${toSha}..${fromSha}`], root))
  if (aheadCount === 0) {
    console.log(`Already up to date: ${options.to} already contains ${options.from} (${fromSha.slice(0, 7)}).`)
    return
  }

  const worktreeBase = mkdtempSync(join(tmpdir(), 'nivaran-release-'))
  const worktree = join(worktreeBase, 'repo')
  let worktreeAdded = false

  try {
    git(['worktree', 'add', '--detach', worktree, toSha], root)
    worktreeAdded = true

    // Perform the merge without committing so excluded paths are removed and verified first.
    const mergeResult = gitRaw(['merge', '--no-commit', '--no-ff', fromSha], worktree)
    const excluded = loadExcludedUnion(root, [toSha, fromSha], worktree)

    const unmergedRaw = gitRaw(['diff', '--name-only', '--diff-filter=U', '-z'], worktree)
    const unmerged = unmergedRaw.stdout ? unmergedRaw.stdout.split('\0').filter(Boolean) : []
    const realConflicts = unmerged.filter(file => !isExcluded(file, excluded))
    const excludedConflicts = unmerged.filter(file => isExcluded(file, excluded))

    if (realConflicts.length > 0) {
      gitRaw(['merge', '--abort'], worktree)
      throw new Error(
        `Release aborted due to non-excluded merge conflict(s):\n` +
          realConflicts.map(file => `  - ${file}`).join('\n') +
          `\nResolve these conflicts between ${options.from} and ${options.to} before retrying.`,
      )
    }

    if (mergeResult.status !== 0 && excludedConflicts.length === 0) {
      gitRaw(['merge', '--abort'], worktree)
      const detail = (mergeResult.stderr || mergeResult.stdout).trim()
      throw new Error(`Merge failed unexpectedly:\n${detail}`)
    }

    if (excludedConflicts.length > 0) {
      git(['rm', '-f', '--ignore-unmatch', '--', ...excludedConflicts], worktree)
    }

    // Remove any excluded files already present or newly introduced by the merge.
    const trackedAfterMerge = git(['ls-files'], worktree).split(/\r?\n/).filter(Boolean)
    const excludedTracked = trackedAfterMerge.filter(file => isExcluded(file, excluded))
    if (excludedTracked.length > 0) {
      git(['rm', '-rf', '--ignore-unmatch', '--', ...excludedTracked], worktree)
    }

    const strippedPaths = [...new Set([...excludedConflicts, ...excludedTracked])].sort()

    // Validate release policy inside the isolated merged worktree before committing anything.
    const policyScript = join(worktree, 'scripts', 'release', 'check-policy.mjs')
    if (!existsSync(policyScript)) {
      throw new Error('Missing scripts/release/check-policy.mjs in the merged release tree.')
    }
    const policy = spawnSync(process.execPath, [policyScript], {
      cwd: worktree,
      encoding: 'utf8',
      stdio: 'inherit',
    })
    if (policy.status !== 0) {
      gitRaw(['merge', '--abort'], worktree)
      throw new Error('Release aborted because check-policy.mjs failed on the merged tree.')
    }

    const commits = git(['log', '--oneline', `${toSha}..${fromSha}`], root)
    const changedStat = git(['diff', '--cached', '--stat'], worktree)

    if (options.dryRun) {
      gitRaw(['merge', '--abort'], worktree)
      console.log(`\n[dry-run] Would merge ${aheadCount} commit(s) from ${options.from} into ${options.to}:`)
      console.log(commits.split(/\r?\n/).map(line => `  ${line}`).join('\n'))
      if (strippedPaths.length > 0) {
        console.log(`\n[dry-run] Automatically excluded ${strippedPaths.length} integration-only path(s):`)
        for (const file of strippedPaths) console.log(`  - ${file}`)
      } else {
        console.log('\n[dry-run] No excluded paths needed stripping.')
      }
      if (changedStat) {
        console.log(`\n[dry-run] Resulting ${options.to} diff stat:\n${changedStat}`)
      }
      console.log(`\n[dry-run] Completed cleanly. ${options.to} and ${options.from} were NOT modified.`)
      return
    }

    git(['commit', '-m', options.message], worktree)
    const releaseSha = git(['rev-parse', 'HEAD'], worktree)

    // Guard against concurrent movement of the target branch before updating it.
    const currentToSha = ensureRefExists(root, toBranchRef, 'target branch')
    if (currentToSha !== toSha) {
      throw new Error(
        `Target branch ${options.to} moved concurrently (${toSha.slice(0, 7)} -> ${currentToSha.slice(0, 7)}). No refs updated.`,
      )
    }

    const currentBranch = git(['branch', '--show-current'], root)
    if (currentBranch === options.to) {
      git(['merge', '--ff-only', releaseSha], root)
    } else {
      git(['update-ref', toBranchRef, releaseSha, toSha], root)
    }

    console.log(`\nRelease committed locally on ${options.to}: ${releaseSha} (from ${aheadCount} commit(s) on ${options.from}).`)
    if (strippedPaths.length > 0) {
      console.log(`Automatically excluded ${strippedPaths.length} integration-only path(s):`)
      for (const file of strippedPaths) console.log(`  - ${file}`)
    }
    if (changedStat) {
      console.log(`\nDiff stat applied to ${options.to}:\n${changedStat}`)
    }
    console.log('\nNext steps (NOT pushed automatically):')
    console.log(`  1. Review: git show --stat ${releaseSha.slice(0, 7)}`)
    console.log(`  2. Verify: npm run lint && npm run typecheck && npm test && npm run build`)
    console.log(`  3. Push when approved: git push origin ${options.to} (or push to a PR branch if branch protection requires a PR)`)
  } finally {
    if (worktreeAdded) {
      gitRaw(['worktree', 'remove', '--force', worktree], root)
      gitRaw(['worktree', 'prune'], root)
    }
    rmSync(worktreeBase, { recursive: true, force: true })
  }
}

try {
  main()
} catch (error) {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
