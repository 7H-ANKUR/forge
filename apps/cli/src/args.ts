/**
 * Parses launcher flags only up to the first unrecognized token. Forward the remainder verbatim so the
 * selected app owns its flags, help text and parse errors.
 * @see [App arguments](../README.md#app-arguments)
 * @module @deepseek-ai/dsh/args
 */

import { Command, CommanderError, InvalidArgumentError } from 'commander'

/** Boot a named profile and hand it the invocation's inner arguments. */
interface ProfileInvocation {
  mode: 'profile'
  profile: string
  /** Shipped template that replaces the named profile. */
  fromDefaultProfile?: string | undefined
  /** Extra patch-list overlays applied after the profile's own layer, in argv order. */
  patches: string[]
  /** Everything after the launcher's own flags, verbatim, for injected app plugins. */
  args: string[]
}

/** Print a composed profile tree and exit without booting. */
interface DumpConfigInvocation {
  mode: 'dump-config'
  profile: string
  /** Shipped template that replaces the named profile. */
  fromDefaultProfile?: string | undefined
  /** Omit the profile's user layer and --patch overlays; print bundle layers only. */
  defaultOnly: boolean
  patches: string[]
}

/** Print declared plugin schemas without mounting the profile. */
interface DumpConfigSchemaInvocation {
  mode: 'dump-config-schema'
  profile: string
  /** Shipped template that replaces the named profile. */
  fromDefaultProfile?: string | undefined
  patches: string[]
}

/** Manage a profile's plugins: forward `args` to pnpm inside the profile directory. */
interface PluginInvocation {
  mode: 'plugin'
  profile: string
  /** Raw pnpm arguments, verbatim. */
  args: string[]
}

/** Manage shared FORGE AI model providers and credentials. */
interface ProviderInvocation {
  mode: 'provider'
  /** Arguments following `provider`, verbatim. */
  args: string[]
}

/** Manage FORGE Agent Skills Vault, routing mode, and external catalogs. */
interface SkillsInvocation {
  mode: 'skills'
  /** Arguments following `skills`, verbatim. */
  args: string[]
}

/** Start the shared local FORGE Web/API runtime server. */
interface ServeInvocation {
  mode: 'serve'
  args: string[]
}

/** Inspect local FORGE installation and runtime health. */
interface StatusInvocation {
  mode: 'status'
  args: string[]
}

/** Manage persistent FORGE project memories from the terminal. */
interface MemoryInvocation {
  mode: 'memory'
  args: string[]
}

/** Execute a FORGE agent task through the shared headless runtime. */
interface RunInvocation {
  mode: 'run'
  args: string[]
}

/** Open the full-screen interactive FORGE Terminal UI (or compact welcome when non-TTY). */
interface TuiInvocation {
  mode: 'tui'
  initialScreen: 'home' | 'chat' | 'swarm'
  args: string[]
}

/** Print the compact non-blocking FORGE welcome screen with live status. */
interface WelcomeInvocation {
  mode: 'welcome'
}

/** Run comprehensive secret-safe diagnostics for the local FORGE installation. */
interface DoctorInvocation {
  mode: 'doctor'
  args: string[]
}

/** Check and install verified updates for the standalone FORGE CLI. */
interface UpdateInvocation {
  mode: 'update'
  args: string[]
}

/** Safely uninstall the standalone FORGE CLI while preserving user data. */
interface UninstallInvocation {
  mode: 'uninstall'
  args: string[]
}

/**
 * {@link parseDshArgs} has already printed help, the version, or usage
 * diagnostics. The caller sets `process.exitCode` and returns so Node drains
 * V8 background tasks instead of blocking in `process.exit`.
 */
interface ExitInvocation {
  mode: 'exit'
  exitCode: number
}

/** The resolved `forge` / `dsh` invocation. */
export type DshInvocation =
  | ProfileInvocation
  | DumpConfigInvocation
  | DumpConfigSchemaInvocation
  | PluginInvocation
  | ProviderInvocation
  | SkillsInvocation
  | ServeInvocation
  | StatusInvocation
  | MemoryInvocation
  | RunInvocation
  | TuiInvocation
  | WelcomeInvocation
  | DoctorInvocation
  | UpdateInvocation
  | UninstallInvocation
  | ExitInvocation

/** Launcher flags for profile boot and configuration dumps. */
interface BootOptions {
  patch?: string[]
  dumpConfig?: boolean
  dumpDefaultConfig?: boolean
  dumpConfigSchema?: boolean
  fromDefaultProfile?: string
}

/**
 * Repeatable single-value collector: `--patch a.yml --patch b.yml`. Never
 * variadic — a variadic `--patch` would swallow the inner arguments.
 */
const collect = (value: string, previous: string[] = []): string[] => [...previous, value]

function selectProfile(value: string, previous?: string): string {
  if (previous !== undefined) throw new InvalidArgumentError('select a profile only once')
  return value
}

function rejectElectronProfile(program: Command, profile: string): void {
  if (profile.toLowerCase() === 'desktop') {
    program.error('error: profile "desktop" is managed exclusively by the Electron application')
  }
}

function formatBanner(version: string): string {
  const useColor = process.stdout.isTTY && !process.env.NO_COLOR
  const orange = (text: string): string => (useColor ? `\x1b[38;5;208m${text}\x1b[0m` : text)
  const bold = (text: string): string => (useColor ? `\x1b[1m${text}\x1b[0m` : text)
  const dim = (text: string): string => (useColor ? `\x1b[2m${text}\x1b[0m` : text)
  return `\n${orange('◆')} ${bold('FORGE CLI')} ${dim(`v${version}`)}\n${dim('Local-first AI agent workspace & runtime launcher')}\n`
}

const HELP_COMMANDS = `
Getting started:
  forge                         show live welcome screen & quick-start tips
  forge status [options]        inspect local FORGE installation and runtime health
  forge doctor [options]        run secret-safe diagnostics with recovery hints

AI and models:
  forge provider <subcommand>   manage AI providers, credentials, and default model

Development:
  forge run "<task>" [options]  execute a task via the shared headless runtime
  forge serve [options]         start the shared local FORGE runtime server
  forge <profile> [app-args...] boot a profile (e.g. web, tui, headless)

Project knowledge:
  forge skills <subcommand>     manage Agent Skills Vault, routing mode, and trust
  forge memory <subcommand>     manage persistent project memory

Integrations:
  forge plugin --profile <name> manage a profile's plugins via pnpm

Maintenance:
  forge update [options]        check and install verified CLI updates
  forge uninstall [options]     remove standalone CLI while preserving $DSH_HOME
  forge version                 print CLI version
  forge help                    show this help screen
`

/** The launcher's own help text; each app prints its own. */
const HELP_EXAMPLES = `
Examples:
  forge serve                               start the shared local FORGE runtime server on 127.0.0.1:3080
  forge status --json                       inspect local FORGE installation and runtime health
  forge run "run the tests"                 execute a task via the shared headless runtime
  forge memory list                         list persistent project memories for the current workspace
  forge memory search "auth"                search project memories from the terminal
  forge web                                 boot the web profile (same as: forge --profile web)
  forge provider list                       list configured AI providers and credentials
  forge provider add openai --default       connect OpenAI (stored in OS credential storage)
  forge provider test openai                verify live connectivity to a configured provider
  forge tui --patch ./extra.yml             boot a custom profile with one extra overlay
  forge tui --resume <session>              arguments after the launcher flags reach the app
  forge plugin --profile tui add <pkg>      install a plugin into the tui profile
  forge skills status                       show FORGE skills vault and routing status
  forge skills list                         list installed skills`

/**
 * Resolve a boot or dump invocation from the launcher flags and the leftover
 * inner arguments.
 * @param program - the command whose options were parsed.
 * @param profile - the profile these flags boot.
 * @param options - the launcher flags commander collected.
 * @param args - the leftover arguments, in argv order.
 * @returns the resolved invocation.
 */
function resolveBoot(program: Command, profile: string, options: BootOptions, args: string[]): DshInvocation {
  const patches = options.patch ?? []
  if (patches.includes('')) program.error('error: --patch needs a path')
  if (options.fromDefaultProfile === '') program.error('error: --from-default-profile needs a name')
  const dumps = [options.dumpConfig, options.dumpDefaultConfig, options.dumpConfigSchema].filter(Boolean)
  if (dumps.length === 0) {
    return { mode: 'profile', profile, fromDefaultProfile: options.fromDefaultProfile, patches, args }
  }
  if (dumps.length > 1) {
    program.error('error: --dump-config, --dump-default-config, and --dump-config-schema are mutually exclusive')
  }
  // The dump is boot-free: it never runs app command-line providers, so it
  // cannot show what those flags would decide, and printing a tree that differs
  // from the same invocation's boot would mislead.
  if (args.length > 0) {
    program.error(`error: config dumps take no app arguments, got ${args.map(argument => JSON.stringify(argument)).join(' ')}`)
  }
  if (options.dumpConfigSchema === true) {
    return { mode: 'dump-config-schema', profile, fromDefaultProfile: options.fromDefaultProfile, patches }
  }
  const defaultOnly = options.dumpDefaultConfig === true
  if (defaultOnly && patches.length > 0) {
    program.error('error: --dump-default-config prints the bundle layers and takes no --patch')
  }
  return { mode: 'dump-config', profile, fromDefaultProfile: options.fromDefaultProfile, defaultOnly, patches }
}

/**
 * Resolve argv into one invocation; help, version, and usage errors are printed
 * before returning an `exit` invocation with the intended status code.
 * @param argv - arguments after the Node binary and script.
 * @param version - version string printed by `--version`.
 * @param manageDesktopProfile - permit Desktop's installed carrier to manage its reserved profile's plugins.
 * @returns the resolved invocation.
 */
export function parseDshArgs(argv: readonly string[], version: string, manageDesktopProfile = false): DshInvocation {
  const first = argv[0]
  if (argv.length === 0) return { mode: 'tui', initialScreen: 'home', args: [] }
  let resolved: DshInvocation | undefined
  // Annotated, not inferred: the actions below call back into `program`, and an
  // inferred type would be circular through its own chain.
  const program: Command = new Command()
  program
    .name('forge')
    .version(version, '-V, --version', 'output the version number')
    .usage('[--profile] <name> [options] [app-args...]\n       forge status [--project <dir>] [--json]\n       forge doctor [--project <dir>] [--json]\n       forge serve [--host <host>] [--port <port>] [--allow-public]\n       forge run "<task>" [--project <dir>] [--model <model>] [--json]\n       forge memory <status|list|search|show|add|forget> [options]\n       forge provider <list|add|test|set-default|remove> [options]\n       forge skills <status|list|search|info|mode|install|sync|...> [options]\n       forge plugin --profile <name> <pnpm-args...>\n       forge update [--check] [--channel stable|nightly] [--version <ver>]\n       forge uninstall [--dry-run] [--yes]')
    .description('forge: boot a FORGE profile or manage local-first AI providers, skills, memory, and plugins.')
    .addHelpText('before', () => formatBanner(version))
    .addHelpText('after', `${HELP_COMMANDS}${HELP_EXAMPLES}`)
    .exitOverride()
    // The launcher's flags come first and end at the first token it does not
    // know; everything from there on belongs to the booted app, including
    // its -h. `dsh -h` with no profile still prints this help, below.
    .helpOption(false)
    .helpCommand(false)
    .allowUnknownOption()
    .passThroughOptions()
    .enablePositionalOptions()
    .argument('[args...]', 'arguments for the booted profile\'s app (see: forge --profile <name> --help)')
    .option('--profile <name>', 'the profile under $DSH_HOME/profiles to boot', selectProfile)
    .option('--from-default-profile <name>', 'replace a custom profile with a fresh copy of a shipped profile template')
    .option('--patch <path>', 'extra patch-list overlay applied after the profile layer (repeatable)', collect)
    .option('--dump-config', 'print the composed profile tree and exit')
    .option('--dump-config-schema', 'print JSON Schema for profile entries and patches without mounting')
    .option('--dump-default-config', 'print the profile tree without its user layer or --patch overlays and exit')
    .action((args: string[], options: BootOptions & { profile?: string }) => {
      // With the app owning -h, the launcher's own help is what a bare
      // `dsh -h` (no profile to hand it to) must print.
      if (options.profile === undefined) {
        if (args.some(argument => argument === '-h' || argument === '--help')) program.help()
        program.error('error: --profile <name> is required')
      }
      const profile = options.profile
      if (profile === '') program.error('error: --profile needs a name')
      rejectElectronProfile(program, profile)
      resolved = resolveBoot(program, profile, options, args)
    })

  if (first === 'plugin') {
    const plugin = program.command('plugin').description('manage a profile\'s plugins by forwarding the remaining arguments to pnpm in the profile directory')
    plugin
      // Commander copies the launcher's disabled help option into subcommands. The
      // forwarder restores its own help and stops reading options at forwarded pnpm input.
      .helpOption('-h, --help', 'show this help')
      .passThroughOptions()
      .requiredOption('--profile <name>', 'the profile whose plugins to manage (initialized on first use)', selectProfile)
      .allowUnknownOption()
      .argument('[args...]', 'pnpm arguments, forwarded verbatim (add <pkg>, remove <pkg>, why <pkg>, ...)')
      .action((args: string[], options: { profile: string }) => {
        if (options.profile === '') program.error('error: --profile needs a name')
        if (!manageDesktopProfile) rejectElectronProfile(plugin, options.profile)
        if (args.length === 0) program.error('error: plugin needs pnpm arguments to forward (e.g. add <package>)')
        resolved = { mode: 'plugin', profile: options.profile.toLowerCase() === 'desktop' ? 'desktop' : options.profile, args }
      })
  }

  if (first === 'provider') {
    const provider = program.command('provider').description('manage shared AI providers, credentials, and default model')
    provider
      .helpOption(false)
      .passThroughOptions()
      .allowUnknownOption()
      .argument('[args...]', 'provider subcommand and options (list, add, test, set-default, remove)')
      .action((args: string[]) => {
        resolved = { mode: 'provider', args }
      })
  }

  if (first === 'skills') {
    const skills = program.command('skills').description('manage FORGE Agent Skills Vault, discovery, routing mode, and trust')
    skills
      .helpOption(false)
      .passThroughOptions()
      .allowUnknownOption()
      .argument('[args...]', 'skills subcommand and options (list, search, info, mode, install, sync, enable, disable, trust)')
      .action((args: string[]) => {
        resolved = { mode: 'skills', args }
      })
  }

  for (const [cmd, desc, mode] of [
    ['serve', 'start the shared local FORGE runtime server', 'serve'],
    ['status', 'show local FORGE installation and runtime health', 'status'],
    ['doctor', 'run secret-safe diagnostics with recovery hints', 'doctor'],
    ['memory', 'manage persistent project memory (list, search, show, add, forget, status)', 'memory'],
    ['run', 'execute a FORGE agent task via the shared headless runtime', 'run'],
    ['update', 'check and install verified CLI updates', 'update'],
    ['uninstall', 'remove standalone CLI while preserving $DSH_HOME', 'uninstall'],
  ] as const) {
    if (first === cmd) {
      program
        .command(cmd)
        .description(desc)
        .helpOption(false)
        .passThroughOptions()
        .allowUnknownOption()
        .argument('[args...]', `${cmd} arguments`)
        .action((args: string[]) => {
          resolved = { mode, args }
        })
    }
  }

  if (first === 'tui' || first === 'chat' || first === 'swarm') {
    const initialScreen = first === 'chat' ? 'chat' : first === 'swarm' ? 'swarm' : 'home'
    program
      .command(first)
      .description(first === 'swarm' ? 'open live Subagents & Swarm Monitor' : 'open the full-screen interactive FORGE Terminal UI')
      .helpOption(false)
      .passThroughOptions()
      .allowUnknownOption()
      .argument('[args...]', `${first} arguments`)
      .action((args: string[]) => {
        resolved = { mode: 'tui', initialScreen, args }
      })
  }

  try {
    if (first === 'help') program.help()
    if (first === 'version') {
      process.stdout.write(`${version}\n`)
      return { mode: 'exit', exitCode: 0 }
    }
    const reserved = new Set(['plugin', 'provider', 'skills', 'serve', 'status', 'doctor', 'memory', 'run', 'tui', 'chat', 'swarm', 'update', 'uninstall', 'help', 'version'])
    const expanded = first !== undefined && !first.startsWith('-') && !reserved.has(first)
      ? ['--profile', ...argv]
      : argv
    program.parse(expanded, { from: 'user' })
  } catch (error) {
    // `.exitOverride()` throws `CommanderError` after writing `--version`, `--help`,
    // or usage diagnostics. Returning lets Node service foreground V8 GC requests
    // from background compiler threads instead of deadlocking in `process.exit`.
    /* v8 ignore next -- exitOverride turns every Commander exit into CommanderError */
    if (!(error instanceof CommanderError)) throw error
    return { mode: 'exit', exitCode: error.exitCode }
  }
  /* v8 ignore next -- an action resolves or Commander throws */
  if (resolved === undefined) throw new Error('forge: no invocation resolved')
  return resolved
}
