/**
 * FORGE Phase 7 Interactive Code Graph Viewer.
 * Renders a bounded SVG node-link graph with pan/zoom/fit/reset, symbol search,
 * Dependencies/Impact/Architecture & Cycles modes, and EXTRACTED vs INFERRED provenance.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type PointerEvent, type ReactNode, type SubmitEvent, type WheelEvent } from 'react'
import { Button, Input, SegmentedTabs, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SegmentedTab } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ForgeCodeGraphLocaleKey } from './locales.ts'
import {
  buildCanvasGraph,
  type CodeGraphMode,
  type ForgeCodeGraphController,
  type GraphCanvasNode,
} from './store.ts'
import styles from './ForgeCodeGraph.module.css'

export interface CodeGraphPageInjected {
  controller: ForgeCodeGraphController
  hooks: {
    snapshot: ForgeCodeGraphController['store']
  }
  t: (key: ForgeCodeGraphLocaleKey) => string
}

export type CodeGraphPageProps = Partial<InjectFace<CodeGraphPageInjected>>

const NODE_W = 148
const NODE_H = 44

export function CodeGraphPage(props: CodeGraphPageProps): ReactNode {
  const { controller, useSnapshot, t } = props
  if (controller === undefined || useSnapshot === undefined || t === undefined) return null
  return <LoadedCodeGraphPage controller={controller} useSnapshot={useSnapshot} t={t} />
}

function LoadedCodeGraphPage({
  controller,
  useSnapshot,
  t,
}: {
  controller: ForgeCodeGraphController
  useSnapshot: NonNullable<CodeGraphPageProps['useSnapshot']>
  t: CodeGraphPageInjected['t']
}): ReactNode {
  const state = useSnapshot(s => s)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null)

  useEffect(() => {
    if (controller.store.getSnapshot().status === 'idle') {
      void controller.loadGraph()
    }
  }, [controller])

  const { nodes, edges } = useMemo(() => buildCanvasGraph(state), [state])
  const nodeMap = useMemo(() => {
    const map = new Map<string, GraphCanvasNode>()
    for (const n of nodes) map.set(n.id, n)
    return map
  }, [nodes])

  const selectedNode = state.selectedNodeId !== null ? nodeMap.get(state.selectedNodeId) ?? null : null

  const connectedNodeIds = useMemo(() => {
    if (state.selectedNodeId === null) return null
    const set = new Set<string>([state.selectedNodeId])
    for (const e of edges) {
      if (e.fromId === state.selectedNodeId) set.add(e.toId)
      if (e.toId === state.selectedNodeId) set.add(e.fromId)
    }
    return set
  }, [edges, state.selectedNodeId])

  const tabs = useMemo((): readonly [SegmentedTab<CodeGraphMode>, ...SegmentedTab<CodeGraphMode>[]] => [
    { value: 'overview', label: t('modeOverview'), id: 'fg-tab-overview', panelId: 'fg-panel' },
    { value: 'deps', label: t('modeDeps'), id: 'fg-tab-deps', panelId: 'fg-panel' },
    { value: 'impact', label: t('modeImpact'), id: 'fg-tab-impact', panelId: 'fg-panel' },
    { value: 'symbols', label: t('modeSymbols'), id: 'fg-tab-symbols', panelId: 'fg-panel' },
    { value: 'arch', label: t('modeArch'), id: 'fg-tab-arch', panelId: 'fg-panel' },
  ], [t])

  const handleModeChange = useCallback((mode: string) => { controller.setMode(mode as CodeGraphMode) }, [controller])
  const handleReindex = useCallback(() => { void controller.reindex(false) }, [controller])
  const handleRefresh = useCallback(() => { void controller.loadGraph() }, [controller])
  const handleSearchDraft = useCallback((e: ChangeEvent<HTMLInputElement>) => { controller.setSearchDraft(e.target.value) }, [controller])
  const handleSearchSubmit = useCallback((e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    void controller.searchSymbols()
  }, [controller])
  const handlePathDraft = useCallback((e: ChangeEvent<HTMLInputElement>) => { controller.setPathToDraft(e.target.value) }, [controller])
  const handleTracePath = useCallback(() => { void controller.tracePath() }, [controller])
  const handleZoomIn = useCallback(() => { setZoom(z => Math.min(2.4, Number((z + 0.2).toFixed(2)))) }, [])
  const handleZoomOut = useCallback(() => { setZoom(z => Math.max(0.45, Number((z - 0.2).toFixed(2)))) }, [])
  const handleReset = useCallback(() => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }, [])
  const handleFit = useCallback(() => {
    setZoom(0.95)
    setPan({ x: 0, y: 0 })
  }, [])

  const onWheel = useCallback((e: WheelEvent<HTMLDivElement>) => {
    const delta = e.deltaY < 0 ? 0.1 : -0.1
    setZoom(z => Math.max(0.45, Math.min(2.4, Number((z + delta).toFixed(2)))))
  }, [])

  const onPointerDown = useCallback((e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('[data-graph-node]')) return
    dragRef.current = { startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y }
    e.currentTarget.setPointerCapture(e.pointerId)
  }, [pan.x, pan.y])

  const onPointerMove = useCallback((e: PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (d === null) return
    setPan({ x: d.origX + (e.clientX - d.startX), y: d.origY + (e.clientY - d.startY) })
  }, [])

  const onPointerUp = useCallback((e: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current !== null && e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    dragRef.current = null
  }, [])

  const handleToggleExtracted = useCallback(() => { controller.toggleFilter('showExtracted') }, [controller])
  const handleToggleInferred = useCallback(() => { controller.toggleFilter('showInferred') }, [controller])
  const handleToggleExternal = useCallback(() => { controller.toggleFilter('showExternal') }, [controller])

  const handleNodeClick = useCallback((node: GraphCanvasNode) => {
    controller.selectNode(node.id, node.relativePath)
    if (node.relativePath !== null) {
      void controller.inspectTarget(node.relativePath)
    }
  }, [controller])

  const handleInspectDeps = useCallback(() => {
    if (state.selectedTarget !== null) void controller.inspectTarget(state.selectedTarget, 'deps')
  }, [controller, state.selectedTarget])

  const handleInspectImpact = useCallback(() => {
    if (state.selectedTarget !== null) void controller.inspectTarget(state.selectedTarget, 'impact')
  }, [controller, state.selectedTarget])

  const overview = state.overview

  return (
    <div className={styles['page']} data-forge-code-graph>
      <header className={styles['header']}>
        <div className={styles['titleBlock']}>
          <h1 className={styles['title']}>{t('graphTitle')}</h1>
          <p className={styles['subtitle']}>{t('graphSubtitle')}</p>
        </div>
        <div className={styles['headerActions']}>
          {state.projectRoot !== null && (
            <>
              <Button variant="outline" size="sm" onClick={handleRefresh} disabled={state.status === 'loading'}>
                {t('refresh')}
              </Button>
              <Button variant="primary" size="sm" onClick={handleReindex} disabled={state.indexing}>
                {state.indexing ? t('indexing') : t('reindex')}
              </Button>
            </>
          )}
        </div>
      </header>

      {state.error !== null && (
        <div className={styles['errorBanner']} role="alert">
          {state.error}
        </div>
      )}

      <div className={styles['modeBar']}>
        <SegmentedTabs
          value={state.mode}
          onChange={handleModeChange}
          items={tabs}
          label={t('graphTitle')}
        />
      </div>

      {state.projectRoot === null ? (
        <div className={styles['empty']}>{t('noProject')}</div>
      ) : (
        <div className={styles['graphLayout']} id="fg-panel">
          {/* Left rail: search, filters, hubs / symbols list */}
          <aside className={styles['sideCard']}>
            <form onSubmit={handleSearchSubmit} className={styles['toolbarGroup']}>
              <Input
                value={state.searchDraft}
                onChange={handleSearchDraft}
                placeholder={t('searchPlaceholder')}
                aria-label={t('searchPlaceholder')}
              />
              <Button type="submit" variant="outline" size="sm" disabled={state.searching}>
                {t('searchBtn')}
              </Button>
            </form>

            <div className={styles['badgeRow']}>
              <Button variant={state.showExtracted ? 'primary' : 'outline'} size="sm" onClick={handleToggleExtracted}>
                {t('extractedBadge')}
              </Button>
              <Button variant={state.showInferred ? 'primary' : 'outline'} size="sm" onClick={handleToggleInferred}>
                {t('inferredBadge')}
              </Button>
              <Button variant={state.showExternal ? 'primary' : 'outline'} size="sm" onClick={handleToggleExternal}>
                Ext
              </Button>
            </div>

            {state.searchQuery.length > 0 || state.mode === 'symbols' ? (
              <>
                <h2 className={styles['sectionHeading']}>
                  Symbols ({state.symbols.length})
                </h2>
                <div className={styles['list']}>
                  {state.symbols.length === 0 ? (
                    <span className={styles['itemMeta']}>
                      {state.searching ? 'Searching...' : 'No matching symbols.'}
                    </span>
                  ) : state.symbols.map(sym => (
                    <button
                      key={sym.id}
                      type="button"
                      className={`${styles['listItem']} ${state.selectedTarget === sym.qualifiedName ? styles['listItemActive'] : ''}`}
                      onClick={() => { void controller.inspectTarget(sym.qualifiedName, 'deps') }}
                    >
                      <span className={styles['itemName']}>{sym.name}</span>
                      <span className={styles['itemMeta']}>{sym.symbolType} · {sym.relativePath}:{sym.startLine}</span>
                    </button>
                  ))}
                </div>
              </>
            ) : state.mode === 'arch' ? (
              <>
                <h2 className={styles['sectionHeading']}>
                  Dependency Cycles ({state.cycles.length})
                </h2>
                <div className={styles['list']}>
                  {state.cycles.length === 0 ? (
                    <span className={styles['itemMeta']}>{t('noCycles')}</span>
                  ) : state.cycles.map((cycle, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className={styles['listItem']}
                      onClick={() => {
                        const first = cycle.files[0]
                        if (first !== undefined) void controller.inspectTarget(first, 'deps')
                      }}
                    >
                      <span className={styles['itemName']}>Cycle #{idx + 1}</span>
                      <span className={styles['itemMeta']}>{cycle.files.join(' -> ')}</span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <h2 className={styles['sectionHeading']}>Hub Files</h2>
                <div className={styles['list']}>
                  {(overview?.hubFiles ?? []).map(hub => (
                    <button
                      key={hub.relativePath}
                      type="button"
                      className={`${styles['listItem']} ${state.selectedTarget === hub.relativePath ? styles['listItemActive'] : ''}`}
                      onClick={() => { void controller.inspectTarget(hub.relativePath) }}
                    >
                      <span className={styles['itemName']}>{hub.relativePath}</span>
                      <span className={styles['itemMeta']}>
                        {hub.symbolCount} syms · in {hub.inDegree} · out {hub.outDegree}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </aside>

          {/* Center: stats strip + interactive SVG node-link canvas */}
          <section className={styles['canvasCard']}>
            <div className={styles['canvasToolbar']}>
              <div className={styles['legend']}>
                <Tag tone="info">{t('extractedBadge')}</Tag>
                <Tag tone="warning">{t('inferredBadge')}</Tag>
                {overview !== null && (
                  <span>
                    {overview.fileCount} files · {overview.symbolCount} symbols · {overview.relationshipCount} edges
                  </span>
                )}
              </div>
              <div className={styles['toolbarGroup']}>
                <Button variant="outline" size="sm" onClick={handleZoomOut}>{t('zoomOut')}</Button>
                <span className={styles['itemMeta']}>{Math.round(zoom * 100)}%</span>
                <Button variant="outline" size="sm" onClick={handleZoomIn}>{t('zoomIn')}</Button>
                <Button variant="outline" size="sm" onClick={handleFit}>{t('fitView')}</Button>
                <Button variant="outline" size="sm" onClick={handleReset}>{t('resetView')}</Button>
              </div>
            </div>

            {state.status === 'loading' && overview === null ? (
              <div className={styles['empty']}>Loading Code Graph...</div>
            ) : overview !== null && overview.fileCount === 0 ? (
              <div className={styles['empty']}>{t('emptyGraph')}</div>
            ) : (
              <div
                className={styles['svgWrap']}
                onWheel={onWheel}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
              >
                <svg className={styles['svg']} viewBox="0 0 760 480" role="img" aria-label={t('graphTitle')}>
                  <defs>
                    <marker id="fg-arrow-ext" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                      <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" opacity="0.72" />
                    </marker>
                  </defs>
                  <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
                    {edges.map((edge) => {
                      const from = nodeMap.get(edge.fromId)
                      const to = nodeMap.get(edge.toId)
                      if (from === undefined || to === undefined) return null
                      const isConnected = connectedNodeIds === null
                        || edge.fromId === state.selectedNodeId
                        || edge.toId === state.selectedNodeId
                      const cls = [
                        edge.edgeOrigin === 'INFERRED' ? styles['edgeInferred'] : styles['edgeExtracted'],
                        !isConnected ? styles['edgeDimmed'] : '',
                      ].filter(Boolean).join(' ')
                      return (
                        <line
                          key={edge.id}
                          x1={from.x}
                          y1={from.y}
                          x2={to.x}
                          y2={to.y}
                          className={cls}
                          markerEnd="url(#fg-arrow-ext)"
                          data-edge-origin={edge.edgeOrigin}
                        >
                          <title>{`${edge.relationshipType} (${edge.edgeOrigin}, conf ${edge.confidence.toFixed(2)}): ${edge.evidence}`}</title>
                        </line>
                      )
                    })}
                    {nodes.map((node) => {
                      const selected = state.selectedNodeId === node.id
                      const dimmed = connectedNodeIds !== null && !connectedNodeIds.has(node.id)
                      return (
                        <g
                          key={node.id}
                          data-graph-node={node.id}
                          transform={`translate(${node.x - NODE_W / 2}, ${node.y - NODE_H / 2})`}
                          style={{ opacity: dimmed ? 0.3 : 1 }}
                          onClick={() => { handleNodeClick(node) }}
                        >
                          <rect
                            width={NODE_W}
                            height={NODE_H}
                            rx={8}
                            className={selected ? styles['nodeRectSelected'] : styles['nodeRect']}
                          />
                          <text x={10} y={18} className={styles['nodeText']}>
                            {node.label.length > 20 ? `${node.label.slice(0, 19)}…` : node.label}
                          </text>
                          <text x={10} y={34} className={styles['nodeSubText']}>
                            {node.subLabel}
                          </text>
                        </g>
                      )
                    })}
                  </g>
                </svg>
              </div>
            )}

            <p className={styles['disclaimer']}>
              {t('extractedHint')} {t('inferredHint')}
            </p>
          </section>

          {/* Right inspector drawer */}
          <aside className={styles['sideCard']} data-graph-inspector>
            <h2 className={styles['sectionHeading']}>Inspector</h2>
            {selectedNode === null && state.selectedTarget === null ? (
              <p className={styles['itemMeta']}>{t('noSelection')}</p>
            ) : (
              <>
                <div>
                  <div className={styles['itemName']}>{state.selectedTarget ?? selectedNode?.label}</div>
                  {selectedNode !== null && (
                    <div className={styles['itemMeta']}>{selectedNode.kind} · {selectedNode.subLabel}</div>
                  )}
                </div>

                {state.selectedTarget !== null && (
                  <div className={styles['toolbarGroup']}>
                    <Button variant="outline" size="sm" onClick={handleInspectDeps}>
                      Deps ({state.depsResult?.dependencies.length ?? 0})
                    </Button>
                    <Button variant="outline" size="sm" onClick={handleInspectImpact}>
                      Impact ({state.impactResult?.dependents.length ?? 0})
                    </Button>
                  </div>
                )}

                {state.selectedTarget !== null && (
                  <div className={styles['toolbarGroup']}>
                    <Input
                      value={state.pathToDraft}
                      onChange={handlePathDraft}
                      placeholder="Trace path to..."
                      aria-label="Trace path target"
                    />
                    <Button variant="outline" size="sm" onClick={handleTracePath}>Path</Button>
                  </div>
                )}

                {state.pathResult !== null && (
                  <div className={styles['list']}>
                    <div className={styles['itemMeta']}>
                      {state.pathResult.found
                        ? `Shortest path (${state.pathResult.steps.length} step(s)):`
                        : 'No path found within depth 5.'}
                    </div>
                    {state.pathResult.steps.map((s, i) => (
                      <div key={i} className={styles['listItem']}>
                        <span className={styles['itemName']}>{s.fromLabel} → {s.toLabel}</span>
                        <span className={styles['itemMeta']}>{s.relationshipType} · {s.edgeOrigin}</span>
                      </div>
                    ))}
                  </div>
                )}

                {state.mode === 'impact' && state.impactResult !== null && (
                  <div className={styles['list']}>
                    <h3 className={styles['sectionHeading']}>
                      Affected Tests ({state.impactResult.affectedTests.length})
                    </h3>
                    {state.impactResult.affectedTests.map(tf => (
                      <span key={tf} className={styles['itemMeta']}>{tf}</span>
                    ))}
                    <h3 className={styles['sectionHeading']}>
                      Dependents ({state.impactResult.dependents.length})
                    </h3>
                    {state.impactResult.dependents.slice(0, 15).map((dep, i) => (
                      <div key={`${dep.nodeId}:${i}`} className={styles['listItem']}>
                        <span className={styles['itemName']}>{dep.label}</span>
                        <div className={styles['badgeRow']}>
                          <Tag tone={dep.edgeOrigin === 'INFERRED' ? 'warning' : 'info'}>
                            {dep.edgeOrigin}
                          </Tag>
                          <span className={styles['itemMeta']}>
                            {dep.relationshipType} · d{dep.depth}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {state.mode !== 'impact' && state.depsResult !== null && (
                  <div className={styles['list']}>
                    <h3 className={styles['sectionHeading']}>
                      Dependencies ({state.depsResult.dependencies.length})
                    </h3>
                    {state.depsResult.dependencies.slice(0, 15).map((dep, i) => (
                      <div key={`${dep.nodeId}:${i}`} className={styles['listItem']}>
                        <span className={styles['itemName']}>{dep.label}</span>
                        <div className={styles['badgeRow']}>
                          <Tag tone={dep.edgeOrigin === 'INFERRED' ? 'warning' : 'info'}>
                            {dep.edgeOrigin}
                          </Tag>
                          <span className={styles['itemMeta']}>
                            {dep.relationshipType} · d{dep.depth}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </aside>
        </div>
      )}
    </div>
  )
}
