import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { hash } from './config.mjs'

function git(directory, args) {
  return spawnSync('git', args, {
    cwd: directory,
    encoding: 'utf8',
    timeout: 10_000,
    windowsHide: true,
  })
}

/** true: primary checkout; false: linked worktree; null: git could not tell (treat as unresolved). */
export function isPrimaryCheckout(directory) {
  const gitDir = git(directory, ['rev-parse', '--path-format=absolute', '--absolute-git-dir'])
  const commonDir = git(directory, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  if (gitDir.status !== 0 || commonDir.status !== 0) return null
  return resolve(gitDir.stdout.trim()) === resolve(commonDir.stdout.trim())
}

export function verificationStatus(directory, configContent) {
  if (!configContent) return { ok: false, reason: 'DFWSC configuration is missing.' }
  const head = git(directory, ['rev-parse', 'HEAD'])
  const status = git(directory, ['status', '--porcelain'])
  if (head.status !== 0 || status.status !== 0) return { ok: false, reason: 'Git state could not be inspected.' }
  if (status.stdout.trim()) return { ok: false, reason: 'The working tree is not clean.' }

  const path = git(directory, ['rev-parse', '--path-format=absolute', '--git-path', 'dfwsc-verification.json'])
  if (path.status !== 0 || !existsSync(path.stdout.trim())) {
    return { ok: false, reason: 'No verification stamp exists.' }
  }
  try {
    const stamp = JSON.parse(readFileSync(path.stdout.trim(), 'utf8'))
    if (stamp.schemaVersion !== 1) return { ok: false, reason: 'The verification stamp is incompatible.' }
    if (stamp.head !== head.stdout.trim()) return { ok: false, reason: 'The current commit has not been verified.' }
    if (stamp.configHash !== hash(configContent)) return { ok: false, reason: 'Verification configuration changed after the last check.' }
    return { ok: true, reason: `Verified at ${stamp.verifiedAt}.` }
  } catch {
    return { ok: false, reason: 'The verification stamp is invalid.' }
  }
}

/** Short name of the checked-out branch; null for a detached HEAD or when git cannot tell. */
export function currentBranch(directory) {
  const r = git(directory, ['symbolic-ref', '--short', '-q', 'HEAD'])
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null
}

/** true: inside a git repository; false: definitely not a repository; null: git failed for another reason. */
export function isInsideRepo(directory) {
  const r = git(directory, ['rev-parse', '--git-dir'])
  if (r.status === 0) return true
  if (r.error) return null
  return /not a git repository/i.test(r.stderr ?? '') ? false : null
}

// Injectable git probes used by the core.
export const defaultGit = { isPrimaryCheckout, isInsideRepo, verificationStatus, currentBranch }
