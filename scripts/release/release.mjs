import { execFileSync, spawnSync } from 'node:child_process'
import console from 'node:console'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

const manifestPath = '.github/main-excluded-paths.txt'
const mainOnlyDeploymentPaths = [
  'vercel.json',
  'render.yaml',
  'render.yml',
  'netlify.toml',
  'fly.toml',
  '.vercelignore',
]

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
          'Creates a clean snapshot-based 2-parent release merge commit from <from> (default: integration)\n' +
          'onto <to> (default: main) in an isolated temporary worktree. Uses <from> as the source of truth\n' +
          'for application code, preserves legitimate <to>-only deployment config, removes excluded\n' +
          'integration-only paths, validates release policy, and commits locally without pushing.',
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

function getBlobSha(root, ref, filePath) {
  const res = gitRaw(['rev-parse', '--verify', '--quiet', `${ref}:${filePath}`], root)
  return res.status === 0 ? res.stdout.trim() : null
}

function getMergeBase(root, refA, refB) {
  const res = gitRaw(['merge-base', refA, refB], root)
  return res.status === 0 ? res.stdout.trim() : null
}

function selectPreservedMainConfig(root, toSha, fromSha, mergeBase, excluded) {
  const preserve = []
  const conflicts = []
  for (const file of mainOnlyDeploymentPaths) {
    if (isExcluded(file, excluded)) continue
    const toBlob = getBlobSha(root, toSha, file)
    if (!toBlob) continue
    const fromBlob = getBlobSha(root, fromSha, file)
    if (!fromBlob) {
      preserve.push({ file, reason: `present only on target branch` })
      continue
    }
    if (toBlob === fromBlob) continue
    const baseBlob = mergeBase ? getBlobSha(root, mergeBase, file) : null
    if (baseBlob && fromBlob === baseBlob) {
      preserve.push({ file, reason: `modified only on target branch since ${mergeBase.slice(0, 7)}` })
    } else if (baseBlob && toBlob === baseBlob) {
      // Only the source branch changed this deployment file since merge-base; keep source version.
      continue
    } else {
      conflicts.push(file)
    }
  }
  return { preserve, conflicts }
}

function verifySnapshotDiff(worktree, fromSha, excluded, preservedSet) {
  const raw = gitRaw(['diff', '--cached', '--name-status', '-z', fromSha], worktree)
  if (raw.status !== 0) {
    throw new Error(`Failed to verify snapshot diff against ${fromSha.slice(0, 7)}: ${(raw.stderr || raw.stdout).trim()}`)
  }
  const tokens = raw.stdout ? raw.stdout.split('\0').filter(Boolean) : []
  const unexpected = []
  for (let i = 0; i < tokens.length; i += 2) {
    const status = tokens[i]
    const file = tokens[i + 1]
    if (!file) continue
    if (status === 'D' && isExcluded(file, excluded)) continue
    if (preservedSet.has(file)) continue
    unexpected.push(`${status}\t${file}`)
  }
  if (unexpected.length > 0) {
    throw new Error(
      `Snapshot verification failed; unexpected difference(s) from source tree:\n` +
        unexpected.map(line => `  - ${line}`).join('\n'),
    )
  }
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

  const mergeBase = getMergeBase(root, toSha, fromSha)
  const initialExcluded = loadExcludedUnion(root, [toSha, fromSha], root)
  const { preserve: preservedConfigs, conflicts: configConflicts } = selectPreservedMainConfig(
    root,
    toSha,
    fromSha,
    mergeBase,
    initialExcluded,
  )
  if (configConflicts.length > 0) {
    throw new Error(
      `Release aborted due to conflicting deployment configuration file(s) changed on both ${options.from} and ${options.to}:\n` +
        configConflicts.map(file => `  - ${file}`).join('\n') +
        `\nReconcile these deployment config files before retrying.`,
    )
  }

  const worktreeBase = mkdtempSync(join(tmpdir(), 'nivaran-release-'))
  const worktree = join(worktreeBase, 'repo')
  let worktreeAdded = false

  try {
    git(['worktree', 'add', '--detach', worktree, toSha], root)
    worktreeAdded = true

    // Build a clean snapshot of `fromSha` in the isolated worktree so prior squash commits
    // on `toSha` cannot cause recurring merge conflicts, then record a 2-parent merge commit
    // (`-p toSha -p fromSha`) to preserve full target history and advance the merge-base.
    git(['read-tree', '--reset', '-u', fromSha], worktree)

    // Restore legitimate target-only deployment configuration files.
    const preservedPaths = preservedConfigs.map(entry => entry.file)
    if (preservedPaths.length > 0) {
      git(['checkout', toSha, '--', ...preservedPaths], worktree)
    }

    const excluded = loadExcludedUnion(root, [toSha, fromSha], worktree)

    // Strip all excluded integration-only paths from the release snapshot (never from `from`).
    const trackedInSnapshot = git(['ls-files'], worktree).split(/\r?\n/).filter(Boolean)
    const strippedPaths = trackedInSnapshot.filter(file => isExcluded(file, excluded)).sort()
    if (strippedPaths.length > 0) {
      git(['rm', '-rf', '--ignore-unmatch', '--', ...strippedPaths], worktree)
    }

    // Verify the staged snapshot matches `fromSha` everywhere except excluded paths and
    // explicitly preserved target-only deployment config.
    verifySnapshotDiff(worktree, fromSha, excluded, new Set(preservedPaths))

    // Validate release policy inside the isolated snapshot worktree before committing anything.
    const policyScript = join(worktree, 'scripts', 'release', 'check-policy.mjs')
    if (!existsSync(policyScript)) {
      throw new Error('Missing scripts/release/check-policy.mjs in the release snapshot tree.')
    }
    const policy = spawnSync(process.execPath, [policyScript], {
      cwd: worktree,
      encoding: 'utf8',
      stdio: 'inherit',
    })
    if (policy.status !== 0) {
      throw new Error('Release aborted because check-policy.mjs failed on the release snapshot tree.')
    }

    const commits = git(['log', '--oneline', `${toSha}..${fromSha}`], root)
    const changedStat = git(['diff', '--cached', '--stat', toSha], worktree)
    const treeSha = git(['write-tree'], worktree)
    const toTreeSha = git(['rev-parse', `${toSha}^{tree}`], root)

    if (options.dryRun) {
      console.log(
        `\n[dry-run] Would snapshot-merge ${aheadCount} commit(s) from ${options.from} (${fromSha.slice(0, 7)}) into ${options.to} (${toSha.slice(0, 7)}):`,
      )
      console.log(commits.split(/\r?\n/).map(line => `  ${line}`).join('\n'))
      if (preservedConfigs.length > 0) {
        console.log(`\n[dry-run] Preserved ${preservedConfigs.length} target deployment config file(s):`)
        for (const entry of preservedConfigs) console.log(`  - ${entry.file} (${entry.reason})`)
      }
      if (strippedPaths.length > 0) {
        console.log(`\n[dry-run] Automatically excluded ${strippedPaths.length} integration-only path(s):`)
        for (const file of strippedPaths) console.log(`  - ${file}`)
      } else {
        console.log('\n[dry-run] No excluded paths needed stripping.')
      }
      if (changedStat) {
        console.log(`\n[dry-run] Resulting ${options.to} diff stat:\n${changedStat}`)
      } else if (treeSha === toTreeSha) {
        console.log(`\n[dry-run] No file changes after exclusions; would record a 2-parent merge commit to advance merge-base.`)
      }
      console.log(
        `\n[dry-run] Completed cleanly (2-parent merge commit would link parents ${toSha.slice(0, 7)} and ${fromSha.slice(0, 7)}). ${options.to} and ${options.from} were NOT modified.`,
      )
      return
    }

    // Create a normal 2-parent merge commit preserving target history and advancing merge-base.
    const releaseSha = git(
      ['commit-tree', treeSha, '-p', toSha, '-p', fromSha, '-m', options.message],
      root,
    )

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

    console.log(
      `\nRelease snapshot committed locally on ${options.to}: ${releaseSha} (parents: ${toSha.slice(0, 7)}, ${fromSha.slice(0, 7)}; from ${aheadCount} commit(s) on ${options.from}).`,
    )
    if (preservedConfigs.length > 0) {
      console.log(`Preserved ${preservedConfigs.length} target deployment config file(s):`)
      for (const entry of preservedConfigs) console.log(`  - ${entry.file} (${entry.reason})`)
    }
    if (strippedPaths.length > 0) {
      console.log(`Automatically excluded ${strippedPaths.length} integration-only path(s):`)
      for (const file of strippedPaths) console.log(`  - ${file}`)
    }
    if (changedStat) {
      console.log(`\nDiff stat applied to ${options.to}:\n${changedStat}`)
    } else if (treeSha === toTreeSha) {
      console.log('\nNo file changes after exclusions; recorded 2-parent merge commit to advance merge-base.')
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
