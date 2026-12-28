/**
 * Client-side state controller for FORGE Phase 7 Interactive Code Graph Viewer
 * and read-only Git Diffs panel. Reads flow directly to `ctx.remote.forgeCodeGraph`.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'

export type CodeGraphMode = 'overview' | 'deps' | 'impact' | 'symbols' | 'arch'

export interface CodeGraphBoundaryDto {
  readonly moduleDirectory: string
  readonly fileCount: number
  readonly symbolCount: number
  readonly externalDependencies: readonly string[]
}

export interface CodeGraphHubFileDto {
  readonly relativePath: string
  readonly symbolCount: number
  readonly inDegree: number
  readonly outDegree: number
}

export interface CodeGraphOverviewDto {
  readonly projectId: string
  readonly fileCount: number
  readonly symbolCount: number
  readonly externalModuleCount: number
  readonly relationshipCount: number
  readonly topDirectories: readonly CodeGraphBoundaryDto[]
  readonly hubFiles: readonly CodeGraphHubFileDto[]
  readonly externalDependencies: readonly string[]
  readonly cyclesCount: number
}

export interface CodeGraphSymbolDto {
  readonly id: string
  readonly name: string
  readonly qualifiedName: string
  readonly symbolType: string
  readonly relativePath: string
  readonly language: string
  readonly startLine: number
  readonly endLine: number
  readonly signature: string
  readonly isExported: boolean
}

export interface CodeGraphNeighborDto {
  readonly nodeId: string
  readonly nodeKind: string
  readonly label: string
  readonly relativePath: string | null
  readonly depth: number
  readonly relationshipType: string
  readonly edgeOrigin: string
  readonly resolutionStatus: string
  readonly confidence: number
  readonly evidence: string
  readonly viaNodeLabel: string
  readonly startLine: number
  readonly endLine: number
}

export interface CodeGraphDepsResultDto {
  readonly target: string
  readonly matchedNodeLabels: readonly string[]
  readonly dependencies: readonly CodeGraphNeighborDto[]
  readonly externalModules: readonly string[]
  readonly truncated: boolean
}

export interface CodeGraphImpactResultDto {
  readonly target: string
  readonly matchedNodeLabels: readonly string[]
  readonly dependents: readonly CodeGraphNeighborDto[]
  readonly affectedFiles: readonly string[]
  readonly affectedTests: readonly string[]
  readonly truncated: boolean
}

export interface CodeGraphCycleDto {
  readonly files: readonly string[]
}

export interface CodeGraphPathStepDto {
  readonly fromLabel: string
  readonly toLabel: string
  readonly relationshipType: string
  readonly edgeOrigin: string
  readonly resolutionStatus: string
  readonly confidence: number
  readonly sourceRelativePath: string | null
  readonly startLine: number
}

export interface CodeGraphPathResultDto {
  readonly from: string
  readonly to: string
  readonly found: boolean
  readonly steps: readonly CodeGraphPathStepDto[]
}

export interface GitChangedFileDto {
  readonly relativePath: string
  readonly oldPath: string | null
  readonly kind: 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked'
  readonly staged: boolean
  readonly unstaged: boolean
  readonly addedLines: number
  readonly deletedLines: number
}

export interface GitWorkspaceChangesDto {
  readonly isGitRepo: boolean
  readonly branch: string | null
  readonly files: readonly GitChangedFileDto[]
  readonly error: string | null
}

export interface GitFileDiffDto {
  readonly relativePath: string
  readonly staged: boolean
  readonly diff: string
  readonly truncated: boolean
  readonly error: string | null
}

export interface GraphCanvasNode {
  readonly id: string
  readonly label: string
  readonly subLabel: string
  readonly kind: 'hub' | 'directory' | 'file' | 'external' | 'symbol'
  readonly relativePath: string | null
  readonly inDegree: number
  readonly outDegree: number
  readonly symbolCount: number
  readonly x: number
  readonly y: number
}

export interface GraphCanvasEdge {
  readonly id: string
  readonly fromId: string
  readonly toId: string
  readonly relationshipType: string
  readonly edgeOrigin: 'EXTRACTED' | 'INFERRED'
  readonly confidence: number
  readonly evidence: string
}

export interface CodeGraphUiState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  indexing: boolean
  projectRoot: string | null
  mode: CodeGraphMode
  overview: CodeGraphOverviewDto | null
  cycles: readonly CodeGraphCycleDto[]
  searchDraft: string
  searchQuery: string
  searching: boolean
  symbols: readonly CodeGraphSymbolDto[]
  selectedTarget: string | null
  selectedNodeId: string | null
  depsResult: CodeGraphDepsResultDto | null
  impactResult: CodeGraphImpactResultDto | null
  pathToDraft: string
  pathResult: CodeGraphPathResultDto | null
  error: string | null
  notice: string | null
  showExtracted: boolean
  showInferred: boolean
  showExternal: boolean
  // Diffs view state
  diffsStatus: 'idle' | 'loading' | 'ready' | 'error'
  diffs: GitWorkspaceChangesDto | null
  selectedDiffKey: string | null
  diffContent: GitFileDiffDto | null
  diffLoading: boolean
  diffsError: string | null
}

const INITIAL_STATE: CodeGraphUiState = {
  status: 'idle',
  indexing: false,
  projectRoot: null,
  mode: 'overview',
  overview: null,
  cycles: [],
  searchDraft: '',
  searchQuery: '',
  searching: false,
  symbols: [],
  selectedTarget: null,
  selectedNodeId: null,
  depsResult: null,
  impactResult: null,
  pathToDraft: '',
  pathResult: null,
  error: null,
  notice: null,
  showExtracted: true,
  showInferred: true,
  showExternal: true,
  diffsStatus: 'idle',
  diffs: null,
  selectedDiffKey: null,
  diffContent: null,
  diffLoading: false,
  diffsError: null,
}

type RemoteResult<T> = Promise<{ ok: true; value: T } | { ok: false; error: { message: string } }>

export interface CodeGraphRemoteLike {
  overview(rootDir: string): RemoteResult<CodeGraphOverviewDto>
  indexWorkspace(rootDir: string, force?: boolean): RemoteResult<unknown>
  findSymbols(rootDir: string, query: string, symbolType?: string, limit?: number): RemoteResult<CodeGraphSymbolDto[]>
  deps(rootDir: string, target: string, maxDepth?: number, maxNodes?: number): RemoteResult<CodeGraphDepsResultDto>
  impact(rootDir: string, target: string, maxDepth?: number, maxNodes?: number): RemoteResult<CodeGraphImpactResultDto>
  path(rootDir: string, fromTarget: string, toTarget: string, maxDepth?: number): RemoteResult<CodeGraphPathResultDto>
  boundaries(rootDir: string, limit?: number): RemoteResult<CodeGraphBoundaryDto[]>
  cycles(rootDir: string, maxDepth?: number, limit?: number): RemoteResult<CodeGraphCycleDto[]>
  gitChanges(rootDir: string): RemoteResult<GitWorkspaceChangesDto>
  gitFileDiff(rootDir: string, relativePath: string, staged?: boolean): RemoteResult<GitFileDiffDto>
}

function getCodeGraphRemote(ctx: ClientContext): CodeGraphRemoteLike | null {
  const remoteObj = Reflect.get(ctx, 'remote') as unknown
  if (remoteObj === undefined || remoteObj === null || typeof remoteObj !== 'object') return null
  const svc = Reflect.get(remoteObj, 'forgeCodeGraph') as CodeGraphRemoteLike | undefined
  return svc ?? null
}

function diffKey(file: GitChangedFileDto): string {
  return `${file.staged ? 'staged' : 'unstaged'}:${file.relativePath}`
}

export class ForgeCodeGraphController {
  readonly store: SnapshotStore<CodeGraphUiState> = createSnapshotStore<CodeGraphUiState>(INITIAL_STATE)
  private readonly ctx: ClientContext
  private loadSeq = 0
  private focusSeq = 0
  private searchSeq = 0
  private diffsSeq = 0
  private diffFileSeq = 0

  constructor(ctx: ClientContext) {
    this.ctx = ctx
  }

  private patch(next: Partial<CodeGraphUiState>): void {
    this.store.set({ ...this.store.getSnapshot(), ...next })
  }

  syncProjectRoot(projectRoot: string | null): void {
    const prev = this.store.getSnapshot()
    if (prev.projectRoot === projectRoot) return
    this.patch({
      projectRoot,
      overview: null,
      cycles: [],
      symbols: [],
      selectedTarget: null,
      selectedNodeId: null,
      depsResult: null,
      impactResult: null,
      pathResult: null,
      error: null,
      notice: null,
      diffs: null,
      selectedDiffKey: null,
      diffContent: null,
      diffsError: null,
      status: prev.status === 'idle' ? 'idle' : 'loading',
      diffsStatus: prev.diffsStatus === 'idle' ? 'idle' : 'loading',
    })
    if (projectRoot !== null && prev.status !== 'idle') {
      void this.loadGraph()
    }
    if (projectRoot !== null && prev.diffsStatus !== 'idle') {
      void this.loadDiffs()
    }
  }

  setMode(mode: CodeGraphMode): void {
    this.patch({ mode, error: null })
    if (mode === 'deps' || mode === 'impact') {
      const target = this.store.getSnapshot().selectedTarget
      if (target !== null) void this.inspectTarget(target)
    }
  }

  setSearchDraft(searchDraft: string): void {
    this.patch({ searchDraft })
  }

  setPathToDraft(pathToDraft: string): void {
    this.patch({ pathToDraft })
  }

  toggleFilter(filter: 'showExtracted' | 'showInferred' | 'showExternal'): void {
    const snap = this.store.getSnapshot()
    this.patch({ [filter]: !snap[filter] })
  }

  selectNode(nodeId: string | null, target: string | null = null): void {
    this.patch({ selectedNodeId: nodeId, ...(target !== null ? { selectedTarget: target } : {}) })
  }

  async loadGraph(): Promise<void> {
    const root = this.store.getSnapshot().projectRoot
    if (root === null || root === '') {
      this.patch({ status: 'ready', overview: null, cycles: [], error: null })
      return
    }
    const remote = getCodeGraphRemote(this.ctx)
    if (remote === null) {
      this.patch({ status: 'error', error: 'Code Graph remote service is unavailable.' })
      return
    }
    const seq = ++this.loadSeq
    this.patch({ status: 'loading', error: null })
    try {
      const [overviewRes, cyclesRes] = await Promise.all([
        remote.overview(root),
        remote.cycles(root, 5, 20),
      ])
      if (seq !== this.loadSeq) return
      if (!overviewRes.ok) {
        this.patch({ status: 'error', error: overviewRes.error.message })
        return
      }
      const nextCycles = cyclesRes.ok ? cyclesRes.value : []
      this.patch({
        status: 'ready',
        overview: overviewRes.value,
        cycles: nextCycles,
        error: null,
      })
    } catch (err: unknown) {
      if (seq !== this.loadSeq) return
      this.patch({ status: 'error', error: err instanceof Error ? err.message : String(err) })
    }
  }

  async reindex(force = false): Promise<void> {
    const root = this.store.getSnapshot().projectRoot
    if (root === null || root === '') return
    const remote = getCodeGraphRemote(this.ctx)
    if (remote === null) {
      this.patch({ error: 'Code Graph remote service is unavailable.' })
      return
    }
    this.patch({ indexing: true, error: null, notice: null })
    try {
      const res = await remote.indexWorkspace(root, force)
      if (!res.ok) {
        this.patch({ indexing: false, error: res.error.message })
        return
      }
      this.patch({ indexing: false, notice: 'Workspace indexed.' })
      await this.loadGraph()
      const currentTarget = this.store.getSnapshot().selectedTarget
      if (currentTarget !== null) {
        await this.inspectTarget(currentTarget)
      }
    } catch (err: unknown) {
      this.patch({ indexing: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  async searchSymbols(explicitQuery?: string): Promise<void> {
    const snap = this.store.getSnapshot()
    const root = snap.projectRoot
    const query = (explicitQuery ?? snap.searchDraft).trim()
    if (root === null || root === '') return
    if (!query) {
      this.patch({ searchQuery: '', symbols: [], searching: false })
      return
    }
    const remote = getCodeGraphRemote(this.ctx)
    if (remote === null) {
      this.patch({ error: 'Code Graph remote service is unavailable.' })
      return
    }
    const seq = ++this.searchSeq
    this.patch({ searchDraft: query, searchQuery: query, searching: true, error: null })
    try {
      const res = await remote.findSymbols(root, query, undefined, 40)
      if (seq !== this.searchSeq) return
      if (!res.ok) {
        this.patch({ searching: false, error: res.error.message })
        return
      }
      this.patch({ searching: false, symbols: res.value, error: null })
    } catch (err: unknown) {
      if (seq !== this.searchSeq) return
      this.patch({ searching: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  async inspectTarget(target: string, preferredMode?: CodeGraphMode): Promise<void> {
    const snap = this.store.getSnapshot()
    const root = snap.projectRoot
    if (root === null || root === '' || !target.trim()) return
    const remote = getCodeGraphRemote(this.ctx)
    if (remote === null) {
      this.patch({ error: 'Code Graph remote service is unavailable.' })
      return
    }
    const seq = ++this.focusSeq
    this.patch({
      selectedTarget: target,
      selectedNodeId: `focus:${target}`,
      ...(preferredMode !== undefined ? { mode: preferredMode } : {}),
      error: null,
    })
    try {
      const [depsRes, impactRes] = await Promise.all([
        remote.deps(root, target, 2, 40),
        remote.impact(root, target, 2, 40),
      ])
      if (seq !== this.focusSeq) return
      this.patch({
        depsResult: depsRes.ok ? depsRes.value : null,
        impactResult: impactRes.ok ? impactRes.value : null,
        error: !depsRes.ok ? depsRes.error.message : (!impactRes.ok ? impactRes.error.message : null),
      })
    } catch (err: unknown) {
      if (seq !== this.focusSeq) return
      this.patch({ error: err instanceof Error ? err.message : String(err) })
    }
  }

  async tracePath(): Promise<void> {
    const snap = this.store.getSnapshot()
    const root = snap.projectRoot
    const fromTarget = snap.selectedTarget?.trim() ?? ''
    const toTarget = snap.pathToDraft.trim()
    if (!root || !fromTarget || !toTarget) return
    const remote = getCodeGraphRemote(this.ctx)
    if (remote === null) return
    try {
      const res = await remote.path(root, fromTarget, toTarget, 5)
      if (!res.ok) {
        this.patch({ error: res.error.message, pathResult: null })
        return
      }
      this.patch({ pathResult: res.value, error: null })
    } catch (err: unknown) {
      this.patch({ error: err instanceof Error ? err.message : String(err), pathResult: null })
    }
  }

  async loadDiffs(): Promise<void> {
    const root = this.store.getSnapshot().projectRoot
    if (root === null || root === '') {
      this.patch({ diffsStatus: 'ready', diffs: null, diffContent: null, selectedDiffKey: null, diffsError: null })
      return
    }
    const remote = getCodeGraphRemote(this.ctx)
    if (remote === null) {
      this.patch({ diffsStatus: 'error', diffsError: 'Diffs remote service is unavailable.' })
      return
    }
    const seq = ++this.diffsSeq
    this.patch({ diffsStatus: 'loading', diffsError: null })
    try {
      const res = await remote.gitChanges(root)
      if (seq !== this.diffsSeq) return
      if (!res.ok) {
        this.patch({ diffsStatus: 'error', diffsError: res.error.message })
        return
      }
      const files = res.value.files
      const prevKey = this.store.getSnapshot().selectedDiffKey
      const keep = prevKey !== null ? files.find(f => diffKey(f) === prevKey) : undefined
      const first = keep ?? files[0]
      this.patch({
        diffsStatus: 'ready',
        diffs: res.value,
        diffsError: res.value.error,
        selectedDiffKey: first !== undefined ? diffKey(first) : null,
        ...(first === undefined ? { diffContent: null } : {}),
      })
      if (first !== undefined) {
        await this.selectDiffFile(first)
      }
    } catch (err: unknown) {
      if (seq !== this.diffsSeq) return
      this.patch({ diffsStatus: 'error', diffsError: err instanceof Error ? err.message : String(err) })
    }
  }

  async selectDiffFile(file: GitChangedFileDto): Promise<void> {
    const root = this.store.getSnapshot().projectRoot
    if (root === null || root === '') return
    const remote = getCodeGraphRemote(this.ctx)
    if (remote === null) return
    const key = diffKey(file)
    const seq = ++this.diffFileSeq
    this.patch({ selectedDiffKey: key, diffLoading: true })
    try {
      const res = await remote.gitFileDiff(root, file.relativePath, file.staged)
      if (seq !== this.diffFileSeq) return
      if (!res.ok) {
        this.patch({ diffLoading: false, diffsError: res.error.message, diffContent: null })
        return
      }
      this.patch({ diffLoading: false, diffContent: res.value, diffsError: res.value.error })
    } catch (err: unknown) {
      if (seq !== this.diffFileSeq) return
      this.patch({ diffLoading: false, diffsError: err instanceof Error ? err.message : String(err), diffContent: null })
    }
  }
}

export function buildCanvasGraph(state: CodeGraphUiState): { nodes: GraphCanvasNode[]; edges: GraphCanvasEdge[] } {
  const nodes: GraphCanvasNode[] = []
  const edges: GraphCanvasEdge[] = []
  const addedNodes = new Set<string>()
  const addedEdges = new Set<string>()

  const pushNode = (node: GraphCanvasNode): void => {
    if (addedNodes.has(node.id)) return
    addedNodes.add(node.id)
    nodes.push(node)
  }

  const pushEdge = (edge: GraphCanvasEdge): void => {
    if (edge.edgeOrigin === 'EXTRACTED' && !state.showExtracted) return
    if (edge.edgeOrigin === 'INFERRED' && !state.showInferred) return
    if (addedEdges.has(edge.id)) return
    addedEdges.add(edge.id)
    edges.push(edge)
  }

  const shortLabel = (raw: string): string => {
    const norm = raw.replaceAll('\\', '/')
    const parts = norm.split('/')
    return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : norm
  }

  if ((state.mode === 'deps' || state.mode === 'impact') && state.selectedTarget !== null) {
    const centerId = `focus:${state.selectedTarget}`
    pushNode({
      id: centerId,
      label: shortLabel(state.selectedTarget),
      subLabel: 'Selected target',
      kind: 'hub',
      relativePath: state.selectedTarget,
      inDegree: state.impactResult?.dependents.length ?? 0,
      outDegree: state.depsResult?.dependencies.length ?? 0,
      symbolCount: 0,
      x: 380,
      y: 230,
    })

    const neighbors = state.mode === 'deps'
      ? (state.depsResult?.dependencies ?? [])
      : (state.impactResult?.dependents ?? [])
    const filtered = neighbors.filter(n => state.showExternal || n.nodeKind !== 'external_module')
    const capped = filtered.slice(0, 24)
    const count = Math.max(1, capped.length)

    for (const [i, n] of capped.entries()) {
      const angle = (Math.PI * 2 * i) / count - Math.PI / 2
      const rx = n.depth > 1 ? 290 : 210
      const ry = n.depth > 1 ? 190 : 140
      const origin: 'EXTRACTED' | 'INFERRED' = n.edgeOrigin === 'INFERRED' ? 'INFERRED' : 'EXTRACTED'
      pushNode({
        id: n.nodeId,
        label: shortLabel(n.label),
        subLabel: `${n.relationshipType} · d${n.depth}`,
        kind: n.nodeKind === 'external_module' ? 'external' : n.nodeKind === 'symbol' ? 'symbol' : 'file',
        relativePath: n.relativePath,
        inDegree: 0,
        outDegree: 0,
        symbolCount: 0,
        x: Math.round(380 + Math.cos(angle) * rx),
        y: Math.round(230 + Math.sin(angle) * ry),
      })
      pushEdge({
        id: `${state.mode}:${i}:${n.nodeId}`,
        fromId: state.mode === 'deps' ? centerId : n.nodeId,
        toId: state.mode === 'deps' ? n.nodeId : centerId,
        relationshipType: n.relationshipType,
        edgeOrigin: origin,
        confidence: n.confidence,
        evidence: n.evidence,
      })
    }
    return { nodes, edges }
  }

  const overview = state.overview
  if (overview === null || overview.fileCount === 0) return { nodes, edges }

  // Overview / Architecture & Cycles: show top hub files around directory nodes + external modules.
  const hubs = overview.hubFiles.slice(0, 12)
  const dirs = overview.topDirectories.slice(0, 6)
  const externals = state.showExternal ? overview.externalDependencies.slice(0, 6) : []

  for (const [i, dir] of dirs.entries()) {
    const angle = (Math.PI * 2 * i) / Math.max(1, dirs.length) - Math.PI / 2
    pushNode({
      id: `dir:${dir.moduleDirectory}`,
      label: shortLabel(dir.moduleDirectory),
      subLabel: `${dir.fileCount} files · ${dir.symbolCount} syms`,
      kind: 'directory',
      relativePath: dir.moduleDirectory,
      inDegree: 0,
      outDegree: dir.externalDependencies.length,
      symbolCount: dir.symbolCount,
      x: Math.round(380 + Math.cos(angle) * 265),
      y: Math.round(230 + Math.sin(angle) * 165),
    })
  }

  for (const [i, hub] of hubs.entries()) {
    const angle = (Math.PI * 2 * i) / Math.max(1, hubs.length) - Math.PI / 3
    const nodeId = `file:${hub.relativePath}`
    pushNode({
      id: nodeId,
      label: shortLabel(hub.relativePath),
      subLabel: `in ${hub.inDegree} · out ${hub.outDegree}`,
      kind: 'hub',
      relativePath: hub.relativePath,
      inDegree: hub.inDegree,
      outDegree: hub.outDegree,
      symbolCount: hub.symbolCount,
      x: Math.round(380 + Math.cos(angle) * 145),
      y: Math.round(230 + Math.sin(angle) * 95),
    })

    const matchedDir = dirs.find(d => hub.relativePath.startsWith(d.moduleDirectory))
    if (matchedDir !== undefined) {
      pushEdge({
        id: `contain:${matchedDir.moduleDirectory}:${hub.relativePath}`,
        fromId: `dir:${matchedDir.moduleDirectory}`,
        toId: nodeId,
        relationshipType: 'CONTAINS',
        edgeOrigin: 'EXTRACTED',
        confidence: 1,
        evidence: matchedDir.moduleDirectory,
      })
    }
  }

  for (const [i, ext] of externals.entries()) {
    const extId = `ext:${ext}`
    const x = 90 + i * 116
    pushNode({
      id: extId,
      label: ext,
      subLabel: 'external',
      kind: 'external',
      relativePath: null,
      inDegree: 0,
      outDegree: 0,
      symbolCount: 0,
      x,
      y: 440,
    })
    const importer = dirs.find(d => d.externalDependencies.includes(ext))
    if (importer !== undefined) {
      pushEdge({
        id: `extedge:${importer.moduleDirectory}:${ext}`,
        fromId: `dir:${importer.moduleDirectory}`,
        toId: extId,
        relationshipType: 'IMPORTS',
        edgeOrigin: 'EXTRACTED',
        confidence: 1,
        evidence: `${importer.moduleDirectory} -> ${ext}`,
      })
    }
  }

  // Highlight cycle relationships when in arch mode.
  for (const [c, cycle] of state.cycles.slice(0, 4).entries()) {
    for (const [i, from] of cycle.files.entries()) {
      const to = cycle.files[(i + 1) % cycle.files.length]
      if (to === undefined) continue
      const fromId = `file:${from}`
      const toId = `file:${to}`
      if (addedNodes.has(fromId) && addedNodes.has(toId)) {
        pushEdge({
          id: `cycle:${c}:${i}`,
          fromId,
          toId,
          relationshipType: 'CYCLE',
          edgeOrigin: 'INFERRED',
          confidence: 0.9,
          evidence: `Cycle: ${from} -> ${to}`,
        })
      }
    }
  }

  return { nodes, edges }
}
