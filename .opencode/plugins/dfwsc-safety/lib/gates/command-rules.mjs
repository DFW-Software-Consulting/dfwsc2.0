import { commandLines } from '../text.mjs'
import { ghPrPattern, parseShell } from '../shell.mjs'

// Segment-level checks run on the parsed command (wrappers, env prefixes, -C,
// multi-line text). The old line regexes stay as a backstop: deny if either hits.
const bypassEnv = /^(?:HUSKY|SKIP)$/i
const commitRunners = new Set(['npm', 'npx', 'yarn', 'pnpm', 'bun', 'make', 'lefthook', 'pre-commit', 'cz', 'git-cz'])
const valueOpts = new Set(['-m', '-F', '-C', '-c', '-t', '--message', '--file', '--author', '--date'])
const forceLong = /^--force(?:-with-lease|-if-includes)?(?:=.*)?$/
const credit = String.raw`(?:co-?authored-by:[^\n]*(?:claude|anthropic)|generated\s+(?:with|by|using)[^\n]*(?:claude|anthropic)|claude[\s-]*code)`
const commitCredit = new RegExp(String.raw`\bgit\b[\s\S]*\bcommit\b[\s\S]*${credit}`, 'i')
const ghPrText = ghPrPattern('create|edit|comment|review')
const prCredit = new RegExp(String.raw`${ghPrText.source}[\s\S]*${credit}`, 'i')
const attribution = { test: (text) => commitCredit.test(text) || prCredit.test(text) }
// `--no-verify` and the abbreviations git accepts for it (fail closed: also the ambiguous --no-v / --no-ve / --no-ver).
const noVerify = /^--no-v(?:e(?:r(?:i(?:fy?)?)?)?)?$/
const pushValueOpts = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec'])

// Options of a git sub-command, skipping the values of message-style options.
function flagsOf(args, extra = new Set()) {
  const flags = []
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--') break
    if (valueOpts.has(args[i]) || extra.has(args[i])) { i += 1; continue }
    if (args[i].startsWith('-')) flags.push(args[i])
  }
  return flags
}
const positionals = (args, extra = new Set()) => {
  const out = []
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--') { out.push(...args.slice(i + 1)); break }
    if (valueOpts.has(args[i]) || extra.has(args[i])) { i += 1; continue }
    if (!args[i].startsWith('-')) out.push(args[i])
  }
  return out
}

// `--no-verify` (or an abbreviation), or for commit `-n` inside a short-flag
// cluster that comes before any value-taking flag (-m/-F/-C/-c/-t): in
// `-mnothing` the n belongs to the value. For push, -n is --dry-run.
const clusterValueFlags = new Set(['m', 'F', 'C', 'c', 't'])
function skipsHooks(args, sub) {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]
    if (a === '--') break
    if (noVerify.test(a)) return true
    if (a.startsWith('--')) { if (!a.includes('=') && valueOpts.has(a)) i += 1; continue }
    if (!a.startsWith('-') || a === '-' || sub !== 'commit') continue
    for (let c = 1; c < a.length; c += 1) {
      if (a[c] === 'n') return true
      if (clusterValueFlags.has(a[c])) { if (c === a.length - 1) i += 1; break }
    }
  }
  return false
}
// The OpenCode automation HTTP route schedules shell commands this guard never sees. Only a parsed
// segment whose executable is an HTTP client (or `opencode api`) with the path as an argument is denied;
// grep/cat/git or `opencode api` to another path are not.
const httpClients = new Set(['curl', 'wget', 'http', 'https', 'httpie', 'xh'])
const automationRoute = /experimental\/automation/i
const gitConfigEnv = /^GIT_CONFIG_(?:COUNT|PARAMETERS|KEY_\d+)$/i

const segmentChecks = {
  'hook-bypass': (seg) => {
    if (Object.keys(seg.env).some((k) => bypassEnv.test(k)) && (seg.git || commitRunners.has(seg.prog))) return true
    if (!seg.git) return false
    if (seg.git.configs.some((c) => /^core\.hooksPath\s*=/i.test(c))) return true
    if (Object.keys(seg.env).some((k) => gitConfigEnv.test(k))) return true
    if (seg.git.sub === 'config') {
      const pos = positionals(seg.git.args)
      if (pos.length >= 2 && /^core\.hookspath$/i.test(pos[0])) return true
    }
    if (!['commit', 'push', 'merge', 'rebase', 'am'].includes(seg.git.sub)) return false
    return skipsHooks(seg.git.args, seg.git.sub)
  },
  'force-push': (seg) => {
    if (seg.git?.sub !== 'push') return false
    return flagsOf(seg.git.args).some((f) => forceLong.test(f) || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(f))
      || positionals(seg.git.args).some((p) => p.startsWith('+'))
  },
  'default-branch-push': (seg, ctx) => {
    if (seg.git?.sub !== 'push') return false
    if (seg.git.targetUnresolved) {
      return { message: 'The push target could not be determined (dynamic argument); push a literal feature branch, not main or master.' }
    }
    const refspecs = positionals(seg.git.args, pushValueOpts).slice(1)
    const isDefault = (dst) => dst === 'main' || dst === 'master'
    if (refspecs.some((p) => isDefault(p.replace(/^\+/, '').split(':').pop().replace(/^refs\/heads\//, '')))) return true
    // No refspec (or HEAD) pushes the current branch. Needs the injected git probe.
    const current = refspecs.length === 0 ? !seg.git.args.some((a) => ['--tags', '--delete', '-d'].includes(a)) : refspecs.includes('HEAD')
    if (!current || typeof ctx.git?.currentBranch !== 'function') return false
    const unknown = { message: 'The branch this push would update could not be determined; push a literal feature branch: git push origin <branch>.' }
    if (seg.dir == null) return unknown
    const branch = ctx.git.currentBranch(seg.dir)
    if (branch == null) return unknown
    return isDefault(branch)
  },
  'branch-delete': (seg) => {
    if (seg.git?.sub !== 'branch') return false
    const flags = flagsOf(seg.git.args)
    const shorts = flags.filter((f) => !f.startsWith('--')).map((f) => f.slice(1)).join('')
    const del = flags.includes('--delete') || /[dD]/.test(shorts)
    const force = flags.includes('--force') || /f/.test(shorts) || /D/.test(shorts)
    return del && force
  },
  'automation-route': (seg) => {
    const client = httpClients.has(seg.prog) || (seg.prog === 'opencode' && seg.argv[1] === 'api')
    return client && seg.argv.slice(1).some((arg) => automationRoute.test(arg))
  },
  'agent-attribution': (seg) => {
    const text = seg.raw ?? ''
    return /\b(?:commit|pr)\b/.test(text) && attribution.test(text)
  },
}

const rules = [
  {
    id: 'hook-bypass',
    message: 'Do not bypass repository hooks.',
    patterns: [
      /\bgit\b[^;&|\n]*\bcommit\b[^;&|\n]*(?:^|\s)-n(?:\s|$)/i,
      /\bgit\b[\s\S]*\b(?:commit|push|merge|rebase|am)\b[\s\S]*--no-v(?:e(?:r(?:i(?:fy?)?)?)?)?(?![\w-])/i,
      /\bgit\b[\s\S]*\bcore\.hooksPath\s*=/i,
    ],
  },
  {
    id: 'force-push',
    message: 'Force pushes are disabled by the DFWSC safety guard.',
    patterns: [
      /\bgit\b[\s\S]*\bpush\b[\s\S]*(?:--force(?:-with-lease|-if-includes)?\b|(?:^|\s)-f(?:\s|$))/i,
      /\bgit\b[\s\S]*\bpush\b[\s\S]*(?:^|\s)\+[^\s;&|]+/i,
    ],
  },
  {
    id: 'default-branch-push',
    message: 'Push a feature branch and merge through a reviewed pull request; do not push directly to main or master.',
    patterns: [
      /\bgit\b[\s\S]*\bpush\b[\s\S]*(?:^|\s)(?:main|master)(?:\s|$)/i,
      /\bgit\b[\s\S]*\bpush\b[\s\S]*HEAD:(?:refs\/heads\/)?(?:main|master)(?:\s|$)/i,
    ],
  },
  {
    id: 'hard-reset',
    message: 'Hard resets can discard work.',
    patterns: [/\bgit\b[\s\S]*\breset\b[\s\S]*--hard\b/i],
  },
  {
    id: 'git-clean',
    message: 'git clean can permanently delete untracked work.',
    patterns: [/\bgit\b[\s\S]*\bclean\b[\s\S]*(?:^|\s)(?:-[a-z]*f[a-z]*|--force)(?:\s|$)/i],
  },
  {
    id: 'forced-checkout',
    message: 'Forced checkout or switch can discard work.',
    patterns: [
      /\bgit\b[\s\S]*\b(?:checkout|switch)\b[\s\S]*(?:--force\b|--discard-changes\b|(?:^|\s)-f(?:\s|$))/i,
    ],
  },
  {
    id: 'forced-worktree-removal',
    message: 'Forced worktree removal can discard work.',
    patterns: [/\bgit\b[\s\S]*\bworktree\s+remove\b[\s\S]*(?:--force\b|(?:^|\s)-[a-z]*f[a-z]*(?:\s|$))/i],
  },
  {
    id: 'branch-delete',
    message: 'Forced branch deletion is disabled.',
    patterns: [
      /\bgit\b[\s\S]*\bbranch\b[\s\S]*(?:^|\s)-[a-zA-Z]*D[a-zA-Z]*(?:\s|$)/,
      /\bgit\b[\s\S]*\bbranch\b[\s\S]*--delete\b[\s\S]*--force\b/,
      /\bgit\b[\s\S]*\bbranch\b[\s\S]*--force\b[\s\S]*--delete\b/,
    ],
  },
  {
    id: 'automation-route',
    message: 'Calling the OpenCode automation API is disabled by the DFWSC safety guard.',
    patterns: [],
  },
  {
    id: 'agent-attribution',
    message: 'Commit and pull-request text must not credit a coding agent.',
    patterns: [
      /\bgit\b[\s\S]*\bcommit\b[\s\S]*(?:co-?authored-by:[^\n]*(?:claude|anthropic)|generated\s+(?:with|by|using)[^\n]*(?:claude|anthropic)|claude[\s-]*code)/i,
      prCredit,
    ],
  },
]

/**
 * Static command rules. `ctx` is optional: { cwd, git } with git.currentBranch(dir)
 * enables the no-refspec push check (`git push` on main/master); without a probe it is skipped.
 */
export function inspectCommand(command, ctx = {}) {
  if (typeof command !== 'string' || command.trim() === '') return null
  const lines = commandLines(command)
  const { segments } = parseShell(command, { cwd: ctx?.cwd ?? null })
  for (const rule of rules) {
    if (lines.some((line) => rule.patterns.some((pattern) => pattern.test(line)))) {
      return { id: rule.id, message: rule.message }
    }
    const check = segmentChecks[rule.id]
    if (!check) continue
    for (const seg of segments) {
      const hit = check(seg, ctx ?? {})
      if (hit) return { id: rule.id, message: hit.message ?? rule.message }
    }
  }
  return null
}
