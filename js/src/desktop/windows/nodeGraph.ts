/*
 * Node graph — types, runtime, ports, cables, and orchestrator.
 */

import type { CableEnds } from '../../sync/doc.js'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A file where it is: `url` gives its bytes (fetch it: as a stream, a buffer, a blob), `target` the storage `path` is in. */
export interface NodeFileData   { kind: 'file';   value: { path: string; name: string; mime: string; target?: string; url?: string } }
export interface NodeTextData   { kind: 'text';   value: string }
export interface NodeBufferData { kind: 'buffer'; value: ArrayBuffer }
/**
 * Bytes as they come. `format` says what they are, for whoever reads them
 * (e.g. { encoding: 'signal/f32', rate, channels }). A stream a node sends is
 * live: every cable from the node gets its own copy of it, from the moment
 * it's connected, so several can read it and one connected late joins in.
 */
export interface NodeStreamData { kind: 'stream'; value: ReadableStream<Uint8Array>; format?: Record<string, unknown> }
/**
 * JSON, with what it is: `type` names its shape, e.g. 'runner.input'. Outputs
 * declare it (output.type) and the graph stamps it on what they emit; inputs
 * may say which types they expect (NodePortDef.types). Names: "<plugin>.<what>".
 */
export interface NodeJsonData   { kind: 'json';   value: unknown; type?: string }
export interface NodeSignalData { kind: 'signal'; value?: unknown }

export type NodeData =
  | NodeFileData
  | NodeTextData
  | NodeBufferData
  | NodeStreamData
  | NodeJsonData
  | NodeSignalData

export type NodeDataKind = NodeData['kind']

export type InputHandler = (data: NodeData) => Promise<NodeData | null>

export interface NodeInputPort {
  on(portName: string, handler: InputHandler): void
}

export interface NodeOutputPort {
  emit(data: NodeData): void
  /**
   * A further output of the window, by name, beside the one it has: one for
   * each of several things it holds, say. Made once the window is there, and
   * `remove`d when what it's for is gone (its cables go with it). `beside`:
   * an element in the window the port is level with.
   */
  port(name: string, opts?: OutputOptions): { emit(data: NodeData): void; remove(): void }
}

export interface OutputOptions { produces?: NodeDataKind; type?: string; beside?: HTMLElement }

export interface NodePortDef {
  name: string
  accepts?: NodeDataKind[]
  /** For JSON: the types this input expects (none: any JSON). Other types can still be wired; the cable says so. */
  types?: string[]
}

export interface NodePluginDef {
  inputs?: NodePortDef[]
  /** What the output emits; for JSON, `type` says which JSON (see NodeJsonData). */
  output?: { produces?: NodeDataKind; type?: string }
  run(inputs: NodeInputPort, output: NodeOutputPort, ui: any): void
}

// ---------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------

interface NodeEntry {
  inputHandlers: Map<string, InputHandler>
  hasOutput: boolean
  /** What each of its outputs is sending, by the output's name ('': the one every node has). */
  outs: Map<string, Out>
  /** A panel (see setPanel): what arrives at an input leaves from the output of the same name. */
  through?: boolean
}

interface Out {
  /** What it last sent out: a cable connected afterwards starts with it. */
  last?: NodeData
  /** The stream it's sending, if it is: a cable connected afterwards joins it. */
  live?: Live
}

/** A stream being passed on to every cable from its node: each has a copy of its own (`copies`, by cable). */
interface Live {
  format?: Record<string, unknown>
  reader:  ReadableStreamDefaultReader<Uint8Array>
  copies:  Map<string, ReadableStreamDefaultController<Uint8Array>>
  over:    boolean
}

/** A copy that isn't read is not filled without end: past this many pieces waiting, new ones are left out of it. */
const MOST_WAITING = 256

interface Cable {
  id: string
  fromWindowId: string
  /** The output it leaves from ('': the window's one output). */
  fromPortName: string
  toWindowId: string
  toPortName: string
}

const nodes  = new Map<string, NodeEntry>()
const cables = new Map<string, Cable>()
let   cableCounter = 0
let   _cableChangedCb: (() => void) | null = null

/** Called when the user connects or removes a cable (not when code does). */
export function onCableChangedListener(cb: () => void): void { _cableChangedCb = cb }

/** A cable was right-clicked: whoever listens shows its menu. `under`: how it's drawn now. */
let _cableMenuCb: ((ends: CableEnds, under: boolean, at: { x: number; y: number }) => void) | null = null
export function onCableMenuListener(cb: (ends: CableEnds, under: boolean, at: { x: number; y: number }) => void): void { _cableMenuCb = cb }

function registerNode(windowId: string, hasOutput: boolean): void {
  nodes.set(windowId, { inputHandlers: new Map(), hasOutput, outs: new Map() })
}

function unregisterNode(windowId: string): void {
  for (const out of nodes.get(windowId)?.outs.values() ?? []) endLive(out)
  nodes.delete(windowId)
  for (const [id, c] of cables) {
    if (c.fromWindowId === windowId || c.toWindowId === windowId) {
      cables.delete(id)
    }
  }
}

function registerInputHandler(windowId: string, portName: string, handler: InputHandler): void {
  nodes.get(windowId)?.inputHandlers.set(portName, handler)
}

function connect(fromWindowId: string, toWindowId: string, toPortName: string, fromPortName = ''): string {
  const id = 'cable-' + (++cableCounter)
  cables.set(id, { id, fromWindowId, fromPortName, toWindowId, toPortName })
  return id
}

/**
 * What the output holds now goes down a new cable: connecting is asking for
 * it. Once the cable is drawn and told of, not before: what receives it may
 * act at once (save what it was given), and the cable is to be there by then.
 */
function replay(cableId: string): void {
  const cable = cables.get(cableId)
  if (!cable) return
  const out = nodes.get(cable.fromWindowId)?.outs.get(cable.fromPortName)
  const now = out?.live && !out.live.over ? copyFor(out.live, cableId) : out?.last
  if (now) deliver(cable, now, new Set([cable.fromWindowId]))
}

/** A copy of a live stream for one cable: what comes from now on. */
function copyFor(live: Live, cableId: string): NodeData {
  const value = new ReadableStream<Uint8Array>({
    start:  controller => { live.copies.set(cableId, controller) },
    cancel: () => { live.copies.delete(cableId) },
  })
  return { kind: 'stream', value, format: live.format }
}

/** Read a node's stream, handing each piece to every copy there is then; when it ends, so do they. */
async function passOn(live: Live): Promise<void> {
  try {
    for (;;) {
      const { done, value } = await live.reader.read()
      if (done) break
      for (const copy of live.copies.values()) if ((copy.desiredSize ?? 0) > -MOST_WAITING) copy.enqueue(value)
    }
  } catch { /* the stream broke: it's over */ }
  live.over = true
  for (const copy of live.copies.values()) { try { copy.close() } catch { /* already closed by its reader */ } }
  live.copies.clear()
}

function endLive(out: Out | undefined): void {
  out?.live?.reader.cancel().catch(() => {})
  if (out) out.live = undefined
}

/** What a node sends from one of its outputs, to every cable from it; kept, for the cables to come. */
function send(fromWindowId: string, data: NodeData, visited: Set<string>, port = ''): void {
  const node = nodes.get(fromWindowId)
  if (!node) return
  const out = node.outs.get(port) ?? {}
  node.outs.set(port, out)
  endLive(out)
  out.last = data.kind === 'stream' ? undefined : data
  const live = data.kind === 'stream' ? { format: data.format, reader: data.value.getReader(), copies: new Map(), over: false } : undefined
  out.live = live
  for (const c of getCablesFrom(fromWindowId)) if (c.fromPortName === port) deliver(c, live ? copyFor(live, c.id) : data, visited)
  if (live) void passOn(live)
}

function disconnect(cableId: string): void {
  // Its copy of a stream, if it has one, ends here.
  const cable = cables.get(cableId)
  const copies = cable && nodes.get(cable.fromWindowId)?.outs.get(cable.fromPortName)?.live?.copies
  try { copies?.get(cableId)?.close() } catch { /* already closed by its reader */ }
  copies?.delete(cableId)
  cables.delete(cableId)
}

function getCablesFrom(windowId: string): Cable[] {
  return [...cables.values()].filter(c => c.fromWindowId === windowId)
}

function getCablesTo(windowId: string): Cable[] {
  return [...cables.values()].filter(c => c.toWindowId === windowId)
}

function runtimeEmit(fromWindowId: string, data: NodeData, port = ''): void {
  send(fromWindowId, data, new Set([fromWindowId]), port)
}

function deliver(cable: Cable, data: NodeData, visited: Set<string>): void {
  const node = nodes.get(cable.toWindowId)
  if (node?.through) {
    // (A way through it is passed once: what comes round to it again stops there. Another of its ways is another matter.)
    const way = `${cable.toWindowId}/${cable.toPortName}`
    if (!visited.has(way)) send(cable.toWindowId, data, new Set(visited).add(way), cable.toPortName)
    return
  }
  const handler = node?.inputHandlers.get(cable.toPortName)
  if (!handler) return

  Promise.resolve(handler(data)).then(result => {
    if (result === null || visited.has(cable.toWindowId)) return
    const nextVisited = new Set(visited)
    nextVisited.add(cable.toWindowId)
    send(cable.toWindowId, result, nextVisited)
  })
}

// ---------------------------------------------------------------------------
// Ports
// ---------------------------------------------------------------------------

const TITLEBAR_H = 37
const SOCKET_D   = 14
const INPUT_GAP  = 28

interface PortRecord {
  el:         HTMLElement
  windowId:   string
  kind:       'input' | 'output'
  portName: string
  placed:     boolean
  /** An output's: the element in its window it's level with (none: the title). A panel's port: the element it's on. */
  beside?:    HTMLElement
  /** A panel's port that isn't to be seen now (nor cabled to). */
  hidden?:    boolean
  // input: kinds this port takes (undefined = anything)
  // output: kind this window emits (undefined = unknown)
  accepts?:   NodeDataKind[]
  produces?:  NodeDataKind
  // JSON types: an output's declared type; an input's expected ones (undefined = any)
  jsonType?:  string
  jsonTypes?: string[]
}

// A cable may connect an output to an input only if the input accepts what the
// output produces. Either side left undeclared means "don't know", so allow it.
function isCompatible(produces: NodeDataKind | undefined, accepts: NodeDataKind[] | undefined): boolean {
  if (!produces || !accepts || accepts.length === 0) return true
  return accepts.includes(produces)
}

/**
 * What a port or cable carries, for its colour (CSS class `kind-<kind>`) and
 * tooltip. 'any' is a side that didn't declare a kind; an input that takes
 * several kinds is 'mixed'.
 */
type ShownKind = NodeDataKind | 'any' | 'mixed'

function inputKind(accepts: NodeDataKind[] | undefined): ShownKind {
  if (!accepts || accepts.length === 0) return 'any'
  return accepts.length === 1 ? accepts[0] : 'mixed'
}

/** A cable carries what its output produces; failing that, what its input takes. */
function cableKind(produces: NodeDataKind | undefined, accepts: NodeDataKind[] | undefined): ShownKind {
  if (produces) return produces
  const k = inputKind(accepts)
  return k === 'mixed' ? 'any' : k
}

function setKind(el: Element, kind: ShownKind): void {
  for (const c of [...el.classList]) if (c.startsWith('kind-')) el.classList.remove(c)
  el.classList.add(`kind-${kind}`)
}

const portRegistry   = new Map<string, PortRecord[]>()
const windowVisible  = new Map<string, boolean>()   // false = workspace-hidden
const windowEls      = new Map<string, HTMLElement>()

/**
 * Where a minimised window's ports go: its taskbar chip, given by the
 * workspace (see setDockLookup). Null means the window itself.
 */
let dockOf: (windowId: string) => HTMLElement | null = () => null

/** Tell the graph where minimised windows are docked. */
export function setDockLookup(f: (windowId: string) => HTMLElement | null): void { dockOf = f }

/** Re-place one window's ports and cables (e.g. it was minimised), or every window's. */
export function relayout(windowId?: string): void {
  for (const id of windowId ? [windowId] : [...portRegistry.keys()]) {
    placeAll(id)
    redrawForWindow(id)
  }
}

function portRegisterWindow(
  windowId:  string,
  winEl:     HTMLElement,
  inputs:    NodePortDef[],
  output:    NodePluginDef['output'],
  onMoved:   () => void,
): void {
  const records: PortRecord[] = []

  if (output) {
    const el = makePortEl('output', windowId, '')
    setKind(el, output.produces ?? 'any')
    el.title = `output: ${output.produces ?? 'any'}${output.type ? ` (${output.type})` : ''}`
    document.body.appendChild(el)
    records.push({ el, windowId, kind: 'output', portName: '', placed: false, produces: output.produces, jsonType: output.type })
  }

  inputs.forEach(def => {
    const el = makePortEl('input', windowId, def.name)
    setKind(el, inputKind(def.accepts))
    el.title = `${def.name}: ${def.accepts?.length ? def.accepts.join(' | ') : 'any'}${def.types?.length ? ` (${def.types.join(' | ')})` : ''}`
    document.body.appendChild(el)
    records.push({ el, windowId, kind: 'input', portName: def.name, placed: false, accepts: def.accepts, jsonTypes: def.types })
  })

  portRegistry.set(windowId, records)
  windowEls.set(windowId, winEl)
  placeAll(windowId)

  const ro = new ResizeObserver(() => { placeAll(windowId); onMoved() })
  ro.observe(winEl)
  winEl.addEventListener('noodleos:windowmoved', () => { placeAll(windowId); onMoved() })
}

function portUnregisterWindow(windowId: string): void {
  portRegistry.get(windowId)?.forEach(r => r.el.remove())
  portRegistry.delete(windowId)
  windowVisible.delete(windowId)
  windowEls.delete(windowId)
}

function placeAll(windowId: string): void {
  const recs  = portRegistry.get(windowId)
  if (recs && panels.has(windowId)) { placePanel(recs); return }
  const winEl = windowEls.get(windowId)
  if (!recs || !winEl) return
  const dock = dockOf(windowId)
  for (const r of recs) r.el.classList.toggle('node-port-docked', !!dock)
  if (dock) { placeDocked(windowId, recs, dock); return }
  // Mid-animation (e.g. restoring from the taskbar) the rect is wrong: place once it ends.
  const running = winEl.getAnimations().filter(a => a.playState === 'running')
  if (running.length > 0) {
    Promise.all(running.map(a => a.finished)).then(() => relayout(windowId), () => relayout(windowId))
    return
  }
  const rect = winEl.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return
  const zIndex = String((parseInt(winEl.style.zIndex) || 800) - 1)
  let inputIdx = 0
  for (const r of recs) {
    r.el.style.zIndex = zIndex
    r.placed = true
    r.el.style.visibility = (windowVisible.get(windowId) !== false) ? '' : 'hidden'
    if (r.kind === 'output') {
      const cx = rect.right
      // Beside the title; or level with what in the window it's the output of, as far as the window reaches.
      const beside = r.beside?.getBoundingClientRect()
      const cy = beside ? Math.max(rect.top + TITLEBAR_H / 2, Math.min(rect.bottom - SOCKET_D, beside.top + beside.height / 2)) : rect.top + TITLEBAR_H / 2
      r.el.style.left = (cx - SOCKET_D / 2) + 'px'
      r.el.style.top  = (cy - SOCKET_D / 2) + 'px'
    } else {
      const cx = rect.left
      const cy = rect.top + TITLEBAR_H + inputIdx * INPUT_GAP + INPUT_GAP / 2
      r.el.style.left = (cx - SOCKET_D / 2) + 'px'
      r.el.style.top  = (cy - SOCKET_D / 2) + 'px'
      inputIdx++
    }
  }
}

/**
 * Ports of a minimised window, along the top edge of its taskbar chip: the
 * inputs spread over the left part, the output near the right end. Above the
 * taskbar, below windows. Cables reach them from above (see redrawCable).
 */
const DOCKED_Z = '760'
function placeDocked(windowId: string, recs: PortRecord[], chip: HTMLElement): void {
  const rect = chip.getBoundingClientRect()
  const visible = windowVisible.get(windowId) !== false && rect.width > 0
  const inputs = recs.filter(r => r.kind === 'input'), outputs = recs.filter(r => r.kind === 'output')
  const d = SOCKET_D * 0.7
  for (const r of recs) {
    r.el.style.zIndex = DOCKED_Z
    r.placed = true
    r.el.style.visibility = visible ? '' : 'hidden'
    const i  = inputs.indexOf(r)
    const cx = r.kind === 'output'
      ? rect.left + rect.width * (outputs.length === 1 ? 0.85 : 0.65 + 0.3 * (outputs.indexOf(r) + 1) / (outputs.length + 1))
      : rect.left + rect.width * 0.6 * (i + 1) / (inputs.length + 1)
    const cy = rect.top
    r.el.style.left = (cx - d / 2) + 'px'
    r.el.style.top  = (cy - d / 2) + 'px'
  }
}

// ---------------------------------------------------------------------------
// Panels: nodes that aren't windows. A panel is some element on the page with
// ports on it, and nothing of its own to do with what arrives: an input's
// data leaves from the output of the same name. (A workspace's inputs and
// outputs are one: see desktop/windows/workspaceIO.ts.)
// ---------------------------------------------------------------------------

/** A panel's port: `on`, the element it hangs under; `shown`, whether it's there to be seen and cabled now. */
export interface PanelPort { side: 'input' | 'output'; name: string; kind?: NodeDataKind; on: HTMLElement; shown: boolean }

const panels = new Set<string>()
const PANEL_Z = '4890'      // over the windows, as the panels themselves are; under a cable being drawn

/** A panel's ports, as they are now: the ones it had and isn't given are taken away. */
export function setPanel(id: string, ports: PanelPort[]): void {
  if (!panels.has(id)) {
    panels.add(id)
    registerNode(id, true)
    nodes.get(id)!.through = true
    portRegistry.set(id, [])
  }
  const recs = portRegistry.get(id)!
  const wanted = (r: PortRecord) => ports.find(p => p.side === r.kind && p.name === r.portName)
  for (const r of recs.filter(r => !wanted(r))) { r.el.remove(); recs.splice(recs.indexOf(r), 1) }
  for (const p of ports) {
    let r = recs.find(r => r.kind === p.side && r.portName === p.name)
    if (!r) {
      const el = makePortEl(p.side, id, '')
      el.dataset.portName = p.name
      if (p.side === 'output') el.addEventListener('mousedown', e => { e.stopPropagation(); beginDrag(id, p.name) })
      document.body.appendChild(el)
      recs.push(r = { el, windowId: id, kind: p.side, portName: p.name, placed: false })
    }
    setKind(r.el, p.kind ?? 'any')
    r.el.title = `${p.name}: ${p.kind ?? 'any'}`
    r.produces = p.side === 'output' ? p.kind : undefined
    r.accepts  = p.side === 'input' && p.kind ? [p.kind] : undefined
    r.beside   = p.on
    r.hidden   = !p.shown
  }
  relayout(id)
}

export function removePanel(id: string): void {
  if (!panels.delete(id)) return
  if (drag?.fromWindowId === id) endDrag()
  for (const c of [...getCablesFrom(id), ...getCablesTo(id)]) { disconnect(c.id); removeCable(c.id) }
  unregisterNode(id)
  portUnregisterWindow(id)
}

/** A panel's ports hang under the elements they're on. */
function placePanel(recs: PortRecord[]): void {
  for (const r of recs) {
    const rect = r.beside?.getBoundingClientRect()
    r.placed = true
    r.el.classList.remove('node-port-docked')
    r.el.style.zIndex = PANEL_Z
    r.el.style.visibility = r.hidden || !rect?.width ? 'hidden' : ''
    if (!rect) continue
    r.el.style.left = (rect.left + rect.width / 2 - SOCKET_D / 2) + 'px'
    r.el.style.top  = (rect.bottom - SOCKET_D / 2) + 'px'
  }
}

/** Is this end of a cable there to be seen: its window shown, or (a panel's) the port itself? */
function endShown(windowId: string, kind: 'input' | 'output', portName: string): boolean {
  // (A window that's gone shows nothing: no cable is left pointing at where it was.)
  if (!panels.has(windowId)) return portRegistry.has(windowId) && windowVisible.get(windowId) !== false
  const r = portRegistry.get(windowId)?.find(r => r.kind === kind && r.portName === portName)
  return !!r && !r.hidden
}

/** Which way a cable leaves an end: down from a panel, up from a window's tab on the bar, sideways from a window. */
const leaning = (windowId: string): boolean | 'down' => panels.has(windowId) ? 'down' : !!dockOf(windowId)

function getCenter(windowId: string, kind: 'input' | 'output', portName: string): { x: number; y: number } | null {
  const recs = portRegistry.get(windowId)
  if (!recs) return null
  const r = recs.find(r => r.kind === kind && r.portName === portName)
  if (!r) return null
  const rect = r.el.getBoundingClientRect()
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}

function getAllInputPorts(): { windowId: string; portName: string; el: HTMLElement; accepts?: NodeDataKind[] }[] {
  const out: { windowId: string; portName: string; el: HTMLElement; accepts?: NodeDataKind[] }[] = []
  for (const recs of portRegistry.values()) {
    for (const r of recs) {
      if (r.kind === 'input' && !r.hidden) out.push({ windowId: r.windowId, portName: r.portName, el: r.el, accepts: r.accepts })
    }
  }
  return out
}

function getOutputProduces(windowId: string, portName = ''): NodeDataKind | undefined {
  return portRegistry.get(windowId)?.find(r => r.kind === 'output' && r.portName === portName)?.produces
}

function portSetWindowVisible(windowId: string, visible: boolean): void {
  windowVisible.set(windowId, visible)
  portRegistry.get(windowId)?.forEach(r => {
    r.el.style.visibility = (visible && r.placed) ? '' : 'hidden'
  })
}

function getOutputEl(windowId: string, portName = ''): HTMLElement | null {
  return portRegistry.get(windowId)?.find(r => r.kind === 'output' && r.portName === portName)?.el ?? null
}

/** A further output for a window (see NodeOutputPort.port). One of that name already there is the one. */
function addOutput(windowId: string, name: string, opts: OutputOptions): void {
  const recs = portRegistry.get(windowId)
  if (!recs || recs.some(r => r.kind === 'output' && r.portName === name)) return
  const el = makePortEl('output', windowId, name)
  setKind(el, opts.produces ?? 'any')
  el.title = `${name}: ${opts.produces ?? 'any'}${opts.type ? ` (${opts.type})` : ''}`
  el.addEventListener('mousedown', e => { e.stopPropagation(); beginDrag(windowId, name) })
  document.body.appendChild(el)
  recs.push({ el, windowId, kind: 'output', portName: name, placed: false, produces: opts.produces, jsonType: opts.type, beside: opts.beside })
  // (What's in the window has moved to make room, and a cable kept from before may have been waiting for this.)
  relayout(windowId)
}

/** Take an output away, and its cables with it (told as the person's doing: they're not kept). */
function removeOutput(windowId: string, name: string): void {
  const recs = portRegistry.get(windowId)
  const at = recs?.findIndex(r => r.kind === 'output' && r.portName === name) ?? -1
  if (!recs || at < 0) return
  const gone = getCablesFrom(windowId).filter(c => c.fromPortName === name)
  for (const c of gone) { disconnect(c.id); removeCable(c.id) }
  if (gone.length) _cableChangedCb?.()
  recs.splice(at, 1)[0].el.remove()
  const outs = nodes.get(windowId)?.outs
  endLive(outs?.get(name))
  outs?.delete(name)
  relayout(windowId)
}

function makePortEl(kind: 'input' | 'output', windowId: string, name: string): HTMLElement {
  const el = document.createElement('div')
  el.className        = `node-port node-port-${kind}`
  el.style.visibility = 'hidden'
  el.dataset.windowId   = windowId
  el.dataset.portName = name
  el.dataset.portKind = kind
  if (name && kind === 'input') {
    const lbl = document.createElement('span')
    lbl.className   = 'node-port-label'
    lbl.textContent = name
    el.appendChild(lbl)
  }
  return el
}

// ---------------------------------------------------------------------------
// Cables
// ---------------------------------------------------------------------------

/**
 * Each cable is drawn in its own full-screen SVG layer, so it can sit at its
 * own depth: just under the higher of its two windows, like their ports. A
 * window brought to the front brings its cables along; they never hide
 * behind it, and other windows still cover cables that belong lower down.
 */
interface CableRecord {
  id:           string
  fromWindowId: string
  fromPortName: string
  toWindowId:   string
  toPortName: string
  /** Beneath every window, as its menu set it (see CableFields.under). */
  under:        boolean
  layer:        SVGSVGElement
  path:         SVGPathElement
  label:        SVGTextElement | null   // JSON cables: the JSON's type, at the middle
}

/**
 * What a JSON cable carries, for its label: the output's declared type. A
 * mismatch is an input that expects other types; it's shown, never blocked.
 */
function jsonLabel(out: PortRecord | undefined, inp: PortRecord | undefined): { text: string; mismatch: boolean } {
  const type = out?.jsonType
  const expected = inp?.jsonTypes
  if (!expected?.length) return { text: type ?? 'json', mismatch: false }
  if (type && expected.includes(type)) return { text: type, mismatch: false }
  return { text: `${type ?? 'json'} ≠ ${expected.join(' | ')}`, mismatch: !!type }
}

/** Where a cable kept beneath the windows is drawn: under all of them (and their docked chips). */
const BENEATH_Z = '700'

/** For the cable being dragged: above every window. */
let dragLayer: SVGSVGElement
const cablePaths = new Map<string, CableRecord>()

function makeCableLayer(zIndex: string): SVGSVGElement {
  const layer = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  layer.classList.add('node-cable-layer')
  Object.assign(layer.style, {
    position: 'fixed', inset: '0', width: '100%', height: '100%',
    overflow: 'visible', zIndex,
  })
  layer.setAttribute('pointer-events', 'none')
  document.body.appendChild(layer)
  return layer
}

/** A window's depth for its cables: under the window itself, or the chip layer when docked. */
function depthOf(windowId: string): number {
  if (panels.has(windowId)) return 0      // (a panel's cable is as deep as its other end)
  if (dockOf(windowId)) return Number(DOCKED_Z) - 1
  return (parseInt(windowEls.get(windowId)?.style.zIndex ?? '') || 800) - 1
}

let drag: {
  fromWindowId: string
  fromPortName: string
  ghost:        SVGPathElement
  snap:         { windowId: string; portName: string } | null
} | null = null

function cableInit(): void {
  dragLayer = makeCableLayer('4950')   // above windows (window.ts Z_WIN_MAX), below modals

  // Before anything under the pointer hears of it: a release nobody passes on still ends the drag.
  document.addEventListener('mousemove', onCableMove, true)
  document.addEventListener('mouseup',   onCableUp, true)
  // A cable is drawn over the port it leaves from, and would take the press
  // meant for the port: a second cable couldn't be started from an output
  // that has one. A press on a cable within an output is the output's.
  document.addEventListener('mousedown', e => {
    if (!(e.target instanceof SVGPathElement) || !e.target.classList.contains('node-cable')) return
    for (const [windowId, recs] of portRegistry) for (const r of recs) {
      if (r.kind !== 'output' || r.hidden) continue
      const box = r.el.getBoundingClientRect()
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) continue
      e.stopPropagation()
      e.preventDefault()
      beginDrag(windowId, r.portName)
      return
    }
  }, true)
  window.addEventListener('blur', endDrag)
}

function addCable(cableId: string, fromWindowId: string, toWindowId: string, toPortName: string, fromPortName = ''): void {
  const path = makeCablePath(false)
  const out = portRegistry.get(fromWindowId)?.find(r => r.kind === 'output' && r.portName === fromPortName)
  const inp = portRegistry.get(toWindowId)?.find(r => r.kind === 'input' && r.portName === toPortName)
  const kind = cableKind(out?.produces, inp?.accepts)
  setKind(path, kind)
  let label: SVGTextElement | null = null
  let what: string = kind
  if (kind === 'json') {
    const l = jsonLabel(out, inp)
    what = l.text
    label = document.createElementNS('http://www.w3.org/2000/svg', 'text')
    label.setAttribute('class', `node-cable-label kind-json${l.mismatch ? ' mismatch' : ''}`)
    label.textContent = l.text
    if (l.mismatch) path.classList.add('mismatch')
  }
  const title = document.createElementNS('http://www.w3.org/2000/svg', 'title')
  title.textContent = `${what} → ${toPortName} (click to disconnect, right-click for more)`
  path.appendChild(title)
  path.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    e.stopPropagation()
    const c = cablePaths.get(cableId)
    if (c) _cableMenuCb?.(endsOf(c), c.under, { x: e.clientX, y: e.clientY })
  })
  path.addEventListener('click', (e) => {
    e.stopPropagation()
    disconnect(cableId)
    removeCable(cableId)
    _cableChangedCb?.()
  })
  const layer = makeCableLayer('750')
  layer.appendChild(path)
  if (label) layer.appendChild(label)
  cablePaths.set(cableId, { id: cableId, fromWindowId, fromPortName, toWindowId, toPortName, under: false, layer, path, label })
  redrawCable(cableId)
}

function removeCable(cableId: string): void {
  cablePaths.get(cableId)?.layer.remove()
  cablePaths.delete(cableId)
}

function cableSetWindowVisible(windowId: string): void {
  for (const c of cablePaths.values()) {
    if (c.fromWindowId === windowId || c.toWindowId === windowId) showCable(c)
  }
}

/** A cable is seen while both its ends are. */
function showCable(c: CableRecord): void {
  c.layer.style.visibility = endShown(c.fromWindowId, 'output', c.fromPortName) && endShown(c.toWindowId, 'input', c.toPortName) ? '' : 'hidden'
}

function redrawForWindow(windowId: string): void {
  for (const [id, c] of cablePaths) {
    if (c.fromWindowId === windowId || c.toWindowId === windowId) redrawCable(id)
  }
}

function redrawCable(cableId: string): void {
  const c = cablePaths.get(cableId)
  if (!c) return
  showCable(c)
  const from = getCenter(c.fromWindowId, 'output', c.fromPortName)
  const to   = getCenter(c.toWindowId,   'input',  c.toPortName)
  if (!from || !to) return
  const curve = cableCurve(from.x, from.y, to.x, to.y, leaning(c.fromWindowId), leaning(c.toWindowId))
  c.path.setAttribute('d', curve.d)
  if (c.label) {
    c.label.setAttribute('x', String(curve.mid.x))
    c.label.setAttribute('y', String(curve.mid.y - 8))
  }
  c.layer.style.zIndex = c.under ? BENEATH_Z : String(Math.max(depthOf(c.fromWindowId), depthOf(c.toWindowId)))
}

function beginDrag(fromWindowId: string, fromPortName = ''): void {
  endDrag()
  const ghost = makeCablePath(true)
  const produces = getOutputProduces(fromWindowId, fromPortName)
  setKind(ghost, produces ?? 'any')
  dragLayer.appendChild(ghost)
  drag = { fromWindowId, fromPortName, ghost, snap: null }
  // Dim the ports this output can't connect to for the duration of the drag.
  for (const inp of getAllInputPorts()) {
    if (inp.windowId !== fromWindowId && !isCompatible(produces, inp.accepts)) {
      inp.el.classList.add('node-port-incompatible')
    }
  }
}

function onCableMove(e: MouseEvent): void {
  if (!drag) return
  // The button was let go where this page wasn't told (over a frame, another window): the drag is over.
  if (e.buttons === 0) { endDrag(); return }
  const from = getCenter(drag.fromWindowId, 'output', drag.fromPortName)
  if (!from) return

  let tx = e.clientX, ty = e.clientY
  let snap: typeof drag.snap = null

  const produces = getOutputProduces(drag.fromWindowId, drag.fromPortName)
  for (const inp of getAllInputPorts()) {
    if (inp.windowId === drag.fromWindowId) continue
    if (!isCompatible(produces, inp.accepts)) continue
    const c = getCenter(inp.windowId, 'input', inp.portName)
    if (!c) continue
    if (Math.hypot(e.clientX - c.x, e.clientY - c.y) < 28) {
      tx = c.x; ty = c.y
      snap = { windowId: inp.windowId, portName: inp.portName }
      inp.el.classList.add('node-port-snap')
    } else {
      inp.el.classList.remove('node-port-snap')
    }
  }

  if (!snap) getAllInputPorts().forEach(i => i.el.classList.remove('node-port-snap'))
  drag.snap = snap
  drag.ghost.setAttribute('d', bezier(from.x, from.y, tx, ty, leaning(drag.fromWindowId), drag.snap ? leaning(drag.snap.windowId) : false))
}

function onCableUp(_e: MouseEvent): void {
  if (!drag) return
  const { fromWindowId, fromPortName, snap } = drag
  endDrag()
  if (snap) connectCable({ fromWindowId, toWindowId: snap.windowId, toPortName: snap.portName, ...(fromPortName ? { fromPortName } : {}) })
}

/** The cable being drawn is let go of: it's no longer there, connected or not. */
function endDrag(): void {
  if (!drag) return
  drag.ghost.remove()
  drag = null
  getAllInputPorts().forEach(i => i.el.classList.remove('node-port-snap', 'node-port-incompatible'))
}

function makeCablePath(isDrag: boolean): SVGPathElement {
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  p.setAttribute('class', isDrag ? 'node-cable node-cable-drag' : 'node-cable')
  p.setAttribute('pointer-events', isDrag ? 'none' : 'stroke')
  p.style.cursor = isDrag ? 'default' : 'pointer'
  return p
}

/**
 * A cable from (x1, y1) to (x2, y2). It leaves an output going right and
 * enters an input from the left; an end docked on a chip goes up instead,
 * and one on a panel down.
 */
function cableCurve(x1: number, y1: number, x2: number, y2: number, fromDocked: boolean | 'down' = false, toDocked: boolean | 'down' = false): { d: string; mid: { x: number; y: number } } {
  const dx = Math.max(Math.abs(x2 - x1) * 0.5, 60)
  const dy = Math.max(Math.abs(y2 - y1) * 0.5, 60)
  const [c1x, c1y] = fromDocked === 'down' ? [x1, y1 + dy] : fromDocked ? [x1, y1 - dy] : [x1 + dx, y1]
  const [c2x, c2y] = toDocked === 'down'   ? [x2, y2 + dy] : toDocked   ? [x2, y2 - dy] : [x2 - dx, y2]
  return {
    d: `M ${x1} ${y1} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${x2} ${y2}`,
    mid: { x: (x1 + 3 * c1x + 3 * c2x + x2) / 8, y: (y1 + 3 * c1y + 3 * c2y + y2) / 8 },   // the curve at t = 1/2
  }
}

function bezier(x1: number, y1: number, x2: number, y2: number, fromDocked: boolean | 'down' = false, toDocked: boolean | 'down' = false): string {
  return cableCurve(x1, y1, x2, y2, fromDocked, toDocked).d
}

// ---------------------------------------------------------------------------
// Plugin def registry
// ---------------------------------------------------------------------------

const defs = new Map<string, NodePluginDef>()

export function registerDef(pluginName: string, def: NodePluginDef): void {
  defs.set(pluginName, def)
}

export function getDef(pluginName: string): NodePluginDef | undefined {
  return defs.get(pluginName)
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

export function init(): void {
  cableInit()
}

// ---------------------------------------------------------------------------
// Pending — bridges the gap between preparePorts() and onWindowCreated()
// A node plugin calls preparePorts(), then immediately calls def.run() which
// internally calls ui.window(), which triggers onWindowCreated() — all sync.
// ---------------------------------------------------------------------------

interface Pending {
  def:             NodePluginDef
  pendingHandlers: { name: string; handler: InputHandler }[]
  emitter:         { fn: (d: NodeData) => void }
  windowIdRef:     { current: string | null }
}

const pending = new Map<string, Pending>()

export function preparePorts(pluginName: string, def: NodePluginDef): {
  inputs: NodeInputPort
  output: NodeOutputPort
} {
  const p: Pending = {
    def,
    pendingHandlers: [],
    emitter: { fn: () => {} },
    windowIdRef: { current: null },
  }
  pending.set(pluginName, p)

  const inputs: NodeInputPort = {
    on(portName, handler) {
      if (p.windowIdRef.current !== null) {
        registerInputHandler(p.windowIdRef.current, portName, handler)
      } else {
        p.pendingHandlers.push({ name: portName, handler })
      }
    },
  }
  const output: NodeOutputPort = {
    emit(data) { p.emitter.fn(data) },
    port(name, opts = {}) {
      const windowId = p.windowIdRef.current
      if (windowId === null) throw new Error('an output is added once the window is there')
      addOutput(windowId, name, opts)
      return { emit: data => runtimeEmit(windowId, data, name), remove: () => removeOutput(windowId, name) }
    },
  }
  return { inputs, output }
}

export function hasPending(pluginName: string): boolean {
  return pending.has(pluginName)
}

export function onWindowCreated(windowId: string, root: HTMLElement, pluginName: string): void {
  const p = pending.get(pluginName)
  if (!p) return
  pending.delete(pluginName)

  const { def, pendingHandlers, emitter, windowIdRef } = p
  const hasOutput = !!def.output

  registerNode(windowId, hasOutput)
  windowIdRef.current = windowId

  for (const { name, handler } of pendingHandlers) {
    registerInputHandler(windowId, name, handler)
  }

  portRegisterWindow(
    windowId,
    root,
    def.inputs ?? [],
    def.output,
    () => redrawForWindow(windowId),
  )

  if (hasOutput) {
    getOutputEl(windowId)?.addEventListener('mousedown', (e) => {
      e.stopPropagation()
      beginDrag(windowId)
    })
  }

  // JSON leaves with its declared type, unless the plugin set one itself.
  const jsonType = def.output?.type
  emitter.fn = (data) => runtimeEmit(windowId,
    jsonType && data.kind === 'json' && !data.type ? { ...data, type: jsonType } : data)
}

export function onWindowVisible(windowId: string, visible: boolean): void {
  portSetWindowVisible(windowId, visible)
  cableSetWindowVisible(windowId)
}

export function onWindowClosed(windowId: string): void {
  if (drag?.fromWindowId === windowId) endDrag()
  for (const c of [...getCablesFrom(windowId), ...getCablesTo(windowId)]) {
    removeCable(c.id)
  }
  unregisterNode(windowId)
  portUnregisterWindow(windowId)
}

/** The cables currently connected. */
export function getCables(): CableEnds[] {
  return [...cables.values()].map(endsOf);
}

/** A cable's ends, as they're kept: the output it leaves from is only said where it isn't the window's one. */
function endsOf(c: { fromWindowId: string; fromPortName: string; toWindowId: string; toPortName: string }): CableEnds {
  return { fromWindowId: c.fromWindowId, toWindowId: c.toWindowId, toPortName: c.toPortName, ...(c.fromPortName ? { fromPortName: c.fromPortName } : {}) };
}

/** Connect a cable (from the synced state; not reported as a user change). */
export function addCableBetween(ends: CableEnds): void {
  // (One that's there already is the one: what a cable brought may have had the screen gone over meanwhile.)
  if (!getCables().some(c => sameEnds(c, ends))) replay(join(ends));
}

/** A cable between these ends, there and drawn; nothing sent down it yet. */
function join(ends: CableEnds): string {
  const cableId = connect(ends.fromWindowId, ends.toWindowId, ends.toPortName, ends.fromPortName ?? '');
  addCable(cableId, ends.fromWindowId, ends.toWindowId, ends.toPortName, ends.fromPortName ?? '');
  return cableId;
}

const sameEnds = (a: CableEnds, b: CableEnds) =>
  a.fromWindowId === b.fromWindowId && a.toWindowId === b.toWindowId && a.toPortName === b.toPortName && (a.fromPortName ?? '') === (b.fromPortName ?? '');

/** Connect a cable as if the person had drawn it: it's reported, so it's kept and synced. `under`: beneath the windows from the start. */
export function connectCable(ends: CableEnds, under = false): void {
  if (getCables().some(c => sameEnds(c, ends))) return;
  const cableId = join(ends);
  setCableUnder(ends, under);
  _cableChangedCb?.();
  replay(cableId);
}

/** Is this cable drawn beneath the windows? */
export function cableIsUnder(ends: CableEnds): boolean {
  return [...cablePaths.values()].some(c => sameEnds(c, ends) && c.under);
}

/** Disconnect a cable as if the person had clicked it away: it's reported. */
export function disconnectCable(ends: CableEnds): void {
  removeCableBetween(ends);
  _cableChangedCb?.();
}

/** Draw a cable beneath every window, or back where cables go (from the synced state). */
export function setCableUnder(ends: CableEnds, under: boolean): void {
  for (const [id, c] of cablePaths) {
    if (!sameEnds(c, ends) || c.under === under) continue;
    c.under = under;
    redrawCable(id);
  }
}

/** Remove a cable (from the synced state; not reported as a user change). */
export function removeCableBetween(ends: CableEnds): void {
  for (const [id, c] of cables) {
    if (sameEnds(c, ends)) {
      disconnect(id);
      removeCable(id);
      return;
    }
  }
}

