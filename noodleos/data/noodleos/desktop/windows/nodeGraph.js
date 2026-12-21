/*
 * Node graph — types, runtime, ports, cables, and orchestrator.
 */
/** A copy that isn't read is not filled without end: past this many pieces waiting, new ones are left out of it. */
const MOST_WAITING = 256;
const nodes = new Map();
const cables = new Map();
let cableCounter = 0;
let _cableChangedCb = null;
/** Called when the user connects or removes a cable (not when code does). */
export function onCableChangedListener(cb) { _cableChangedCb = cb; }
/** A cable was right-clicked: whoever listens shows its menu. `under`: how it's drawn now. */
let _cableMenuCb = null;
export function onCableMenuListener(cb) { _cableMenuCb = cb; }
function registerNode(windowId, hasOutput) {
    nodes.set(windowId, { inputHandlers: new Map(), hasOutput });
}
function unregisterNode(windowId) {
    endLive(nodes.get(windowId));
    nodes.delete(windowId);
    for (const [id, c] of cables) {
        if (c.fromWindowId === windowId || c.toWindowId === windowId) {
            cables.delete(id);
        }
    }
}
function registerInputHandler(windowId, portName, handler) {
    nodes.get(windowId)?.inputHandlers.set(portName, handler);
}
function connect(fromWindowId, toWindowId, toPortName) {
    const id = 'cable-' + (++cableCounter);
    const cable = { id, fromWindowId, toWindowId, toPortName };
    cables.set(id, cable);
    // What the node holds now goes down the new cable: connecting is asking for it.
    const node = nodes.get(fromWindowId);
    const now = node?.live && !node.live.over ? copyFor(node.live, id) : node?.last;
    if (now)
        deliver(cable, now, new Set([fromWindowId]));
    return id;
}
/** A copy of a live stream for one cable: what comes from now on. */
function copyFor(live, cableId) {
    const value = new ReadableStream({
        start: controller => { live.copies.set(cableId, controller); },
        cancel: () => { live.copies.delete(cableId); },
    });
    return { kind: 'stream', value, format: live.format };
}
/** Read a node's stream, handing each piece to every copy there is then; when it ends, so do they. */
async function passOn(live) {
    try {
        for (;;) {
            const { done, value } = await live.reader.read();
            if (done)
                break;
            for (const copy of live.copies.values())
                if ((copy.desiredSize ?? 0) > -MOST_WAITING)
                    copy.enqueue(value);
        }
    }
    catch { /* the stream broke: it's over */ }
    live.over = true;
    for (const copy of live.copies.values()) {
        try {
            copy.close();
        }
        catch { /* already closed by its reader */ }
    }
    live.copies.clear();
}
function endLive(node) {
    node?.live?.reader.cancel().catch(() => { });
    if (node)
        node.live = undefined;
}
/** What a node sends, to every cable from it; kept, for the cables to come. */
function send(fromWindowId, data, visited) {
    const node = nodes.get(fromWindowId);
    if (!node)
        return;
    endLive(node);
    node.last = data.kind === 'stream' ? undefined : data;
    const live = data.kind === 'stream' ? { format: data.format, reader: data.value.getReader(), copies: new Map(), over: false } : undefined;
    node.live = live;
    for (const c of getCablesFrom(fromWindowId))
        deliver(c, live ? copyFor(live, c.id) : data, visited);
    if (live)
        void passOn(live);
}
function disconnect(cableId) {
    // Its copy of a stream, if it has one, ends here.
    const copies = nodes.get(cables.get(cableId)?.fromWindowId ?? '')?.live?.copies;
    try {
        copies?.get(cableId)?.close();
    }
    catch { /* already closed by its reader */ }
    copies?.delete(cableId);
    cables.delete(cableId);
}
function getCablesFrom(windowId) {
    return [...cables.values()].filter(c => c.fromWindowId === windowId);
}
function getCablesTo(windowId) {
    return [...cables.values()].filter(c => c.toWindowId === windowId);
}
function runtimeEmit(fromWindowId, data) {
    send(fromWindowId, data, new Set([fromWindowId]));
}
function deliver(cable, data, visited) {
    const handler = nodes.get(cable.toWindowId)?.inputHandlers.get(cable.toPortName);
    if (!handler)
        return;
    Promise.resolve(handler(data)).then(result => {
        if (result === null || visited.has(cable.toWindowId))
            return;
        const nextVisited = new Set(visited);
        nextVisited.add(cable.toWindowId);
        send(cable.toWindowId, result, nextVisited);
    });
}
// ---------------------------------------------------------------------------
// Ports
// ---------------------------------------------------------------------------
const TITLEBAR_H = 37;
const SOCKET_D = 14;
const INPUT_GAP = 28;
// A cable may connect an output to an input only if the input accepts what the
// output produces. Either side left undeclared means "don't know", so allow it.
function isCompatible(produces, accepts) {
    if (!produces || !accepts || accepts.length === 0)
        return true;
    return accepts.includes(produces);
}
function inputKind(accepts) {
    if (!accepts || accepts.length === 0)
        return 'any';
    return accepts.length === 1 ? accepts[0] : 'mixed';
}
/** A cable carries what its output produces; failing that, what its input takes. */
function cableKind(produces, accepts) {
    if (produces)
        return produces;
    const k = inputKind(accepts);
    return k === 'mixed' ? 'any' : k;
}
function setKind(el, kind) {
    for (const c of [...el.classList])
        if (c.startsWith('kind-'))
            el.classList.remove(c);
    el.classList.add(`kind-${kind}`);
}
const portRegistry = new Map();
const windowVisible = new Map(); // false = workspace-hidden
const windowEls = new Map();
/**
 * Where a minimised window's ports go: its taskbar chip, given by the
 * workspace (see setDockLookup). Null means the window itself.
 */
let dockOf = () => null;
/** Tell the graph where minimised windows are docked. */
export function setDockLookup(f) { dockOf = f; }
/** Re-place one window's ports and cables (e.g. it was minimised), or every window's. */
export function relayout(windowId) {
    for (const id of windowId ? [windowId] : [...portRegistry.keys()]) {
        placeAll(id);
        redrawForWindow(id);
    }
}
function portRegisterWindow(windowId, winEl, inputs, output, onMoved) {
    const records = [];
    if (output) {
        const el = makePortEl('output', windowId, '');
        setKind(el, output.produces ?? 'any');
        el.title = `output: ${output.produces ?? 'any'}${output.type ? ` (${output.type})` : ''}`;
        document.body.appendChild(el);
        records.push({ el, windowId, kind: 'output', portName: '', placed: false, produces: output.produces, jsonType: output.type });
    }
    inputs.forEach(def => {
        const el = makePortEl('input', windowId, def.name);
        setKind(el, inputKind(def.accepts));
        el.title = `${def.name}: ${def.accepts?.length ? def.accepts.join(' | ') : 'any'}${def.types?.length ? ` (${def.types.join(' | ')})` : ''}`;
        document.body.appendChild(el);
        records.push({ el, windowId, kind: 'input', portName: def.name, placed: false, accepts: def.accepts, jsonTypes: def.types });
    });
    portRegistry.set(windowId, records);
    windowEls.set(windowId, winEl);
    placeAll(windowId);
    const ro = new ResizeObserver(() => { placeAll(windowId); onMoved(); });
    ro.observe(winEl);
    winEl.addEventListener('noodleos:windowmoved', () => { placeAll(windowId); onMoved(); });
}
function portUnregisterWindow(windowId) {
    portRegistry.get(windowId)?.forEach(r => r.el.remove());
    portRegistry.delete(windowId);
    windowVisible.delete(windowId);
    windowEls.delete(windowId);
}
function placeAll(windowId) {
    const recs = portRegistry.get(windowId);
    const winEl = windowEls.get(windowId);
    if (!recs || !winEl)
        return;
    const dock = dockOf(windowId);
    for (const r of recs)
        r.el.classList.toggle('node-port-docked', !!dock);
    if (dock) {
        placeDocked(windowId, recs, dock);
        return;
    }
    // Mid-animation (e.g. restoring from the taskbar) the rect is wrong: place once it ends.
    const running = winEl.getAnimations().filter(a => a.playState === 'running');
    if (running.length > 0) {
        Promise.all(running.map(a => a.finished)).then(() => relayout(windowId), () => relayout(windowId));
        return;
    }
    const rect = winEl.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0)
        return;
    const zIndex = String((parseInt(winEl.style.zIndex) || 800) - 1);
    let inputIdx = 0;
    for (const r of recs) {
        r.el.style.zIndex = zIndex;
        r.placed = true;
        r.el.style.visibility = (windowVisible.get(windowId) !== false) ? '' : 'hidden';
        if (r.kind === 'output') {
            const cx = rect.right;
            const cy = rect.top + TITLEBAR_H / 2;
            r.el.style.left = (cx - SOCKET_D / 2) + 'px';
            r.el.style.top = (cy - SOCKET_D / 2) + 'px';
        }
        else {
            const cx = rect.left;
            const cy = rect.top + TITLEBAR_H + inputIdx * INPUT_GAP + INPUT_GAP / 2;
            r.el.style.left = (cx - SOCKET_D / 2) + 'px';
            r.el.style.top = (cy - SOCKET_D / 2) + 'px';
            inputIdx++;
        }
    }
}
/**
 * Ports of a minimised window, along the top edge of its taskbar chip: the
 * inputs spread over the left part, the output near the right end. Above the
 * taskbar, below windows. Cables reach them from above (see redrawCable).
 */
const DOCKED_Z = '760';
function placeDocked(windowId, recs, chip) {
    const rect = chip.getBoundingClientRect();
    const visible = windowVisible.get(windowId) !== false && rect.width > 0;
    const inputs = recs.filter(r => r.kind === 'input');
    const d = SOCKET_D * 0.7;
    for (const r of recs) {
        r.el.style.zIndex = DOCKED_Z;
        r.placed = true;
        r.el.style.visibility = visible ? '' : 'hidden';
        const i = inputs.indexOf(r);
        const cx = r.kind === 'output'
            ? rect.left + rect.width * 0.85
            : rect.left + rect.width * 0.6 * (i + 1) / (inputs.length + 1);
        const cy = rect.top;
        r.el.style.left = (cx - d / 2) + 'px';
        r.el.style.top = (cy - d / 2) + 'px';
    }
}
function getCenter(windowId, kind, portName) {
    const recs = portRegistry.get(windowId);
    if (!recs)
        return null;
    const r = recs.find(r => r.kind === kind && (kind === 'output' ? true : r.portName === portName));
    if (!r)
        return null;
    const rect = r.el.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}
function getAllInputPorts() {
    const out = [];
    for (const recs of portRegistry.values()) {
        for (const r of recs) {
            if (r.kind === 'input')
                out.push({ windowId: r.windowId, portName: r.portName, el: r.el, accepts: r.accepts });
        }
    }
    return out;
}
function getOutputProduces(windowId) {
    return portRegistry.get(windowId)?.find(r => r.kind === 'output')?.produces;
}
function portSetWindowVisible(windowId, visible) {
    windowVisible.set(windowId, visible);
    portRegistry.get(windowId)?.forEach(r => {
        r.el.style.visibility = (visible && r.placed) ? '' : 'hidden';
    });
}
function getOutputEl(windowId) {
    return portRegistry.get(windowId)?.find(r => r.kind === 'output')?.el ?? null;
}
function makePortEl(kind, windowId, name) {
    const el = document.createElement('div');
    el.className = `node-port node-port-${kind}`;
    el.style.visibility = 'hidden';
    el.dataset.windowId = windowId;
    el.dataset.portName = name;
    el.dataset.portKind = kind;
    if (name) {
        const lbl = document.createElement('span');
        lbl.className = 'node-port-label';
        lbl.textContent = name;
        el.appendChild(lbl);
    }
    return el;
}
/**
 * What a JSON cable carries, for its label: the output's declared type. A
 * mismatch is an input that expects other types; it's shown, never blocked.
 */
function jsonLabel(out, inp) {
    const type = out?.jsonType;
    const expected = inp?.jsonTypes;
    if (!expected?.length)
        return { text: type ?? 'json', mismatch: false };
    if (type && expected.includes(type))
        return { text: type, mismatch: false };
    return { text: `${type ?? 'json'} ≠ ${expected.join(' | ')}`, mismatch: !!type };
}
/** Where a cable kept beneath the windows is drawn: under all of them (and their docked chips). */
const BENEATH_Z = '700';
/** For the cable being dragged: above every window. */
let dragLayer;
const cablePaths = new Map();
function makeCableLayer(zIndex) {
    const layer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    layer.classList.add('node-cable-layer');
    Object.assign(layer.style, {
        position: 'fixed', inset: '0', width: '100%', height: '100%',
        overflow: 'visible', zIndex,
    });
    layer.setAttribute('pointer-events', 'none');
    document.body.appendChild(layer);
    return layer;
}
/** A window's depth for its cables: under the window itself, or the chip layer when docked. */
function depthOf(windowId) {
    if (dockOf(windowId))
        return Number(DOCKED_Z) - 1;
    return (parseInt(windowEls.get(windowId)?.style.zIndex ?? '') || 800) - 1;
}
let drag = null;
function cableInit() {
    dragLayer = makeCableLayer('4950'); // above windows (window.ts Z_WIN_MAX), below modals
    document.addEventListener('mousemove', onCableMove);
    document.addEventListener('mouseup', onCableUp);
}
function addCable(cableId, fromWindowId, toWindowId, toPortName) {
    const path = makeCablePath(false);
    const out = portRegistry.get(fromWindowId)?.find(r => r.kind === 'output');
    const inp = portRegistry.get(toWindowId)?.find(r => r.kind === 'input' && r.portName === toPortName);
    const kind = cableKind(out?.produces, inp?.accepts);
    setKind(path, kind);
    let label = null;
    let what = kind;
    if (kind === 'json') {
        const l = jsonLabel(out, inp);
        what = l.text;
        label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        label.setAttribute('class', `node-cable-label kind-json${l.mismatch ? ' mismatch' : ''}`);
        label.textContent = l.text;
        if (l.mismatch)
            path.classList.add('mismatch');
    }
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = `${what} → ${toPortName} (click to disconnect, right-click for more)`;
    path.appendChild(title);
    path.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const c = cablePaths.get(cableId);
        if (c)
            _cableMenuCb?.({ fromWindowId, toWindowId, toPortName }, c.under, { x: e.clientX, y: e.clientY });
    });
    path.addEventListener('click', (e) => {
        e.stopPropagation();
        disconnect(cableId);
        removeCable(cableId);
        _cableChangedCb?.();
    });
    const layer = makeCableLayer('750');
    layer.appendChild(path);
    if (label)
        layer.appendChild(label);
    cablePaths.set(cableId, { id: cableId, fromWindowId, toWindowId, toPortName, under: false, layer, path, label });
    redrawCable(cableId);
}
function removeCable(cableId) {
    cablePaths.get(cableId)?.layer.remove();
    cablePaths.delete(cableId);
}
function cableSetWindowVisible(windowId, visible) {
    for (const c of cablePaths.values()) {
        if (c.fromWindowId === windowId || c.toWindowId === windowId) {
            c.layer.style.visibility = visible ? '' : 'hidden';
        }
    }
}
function redrawForWindow(windowId) {
    for (const [id, c] of cablePaths) {
        if (c.fromWindowId === windowId || c.toWindowId === windowId)
            redrawCable(id);
    }
}
function redrawCable(cableId) {
    const c = cablePaths.get(cableId);
    if (!c)
        return;
    const from = getCenter(c.fromWindowId, 'output', '');
    const to = getCenter(c.toWindowId, 'input', c.toPortName);
    if (!from || !to)
        return;
    const curve = cableCurve(from.x, from.y, to.x, to.y, !!dockOf(c.fromWindowId), !!dockOf(c.toWindowId));
    c.path.setAttribute('d', curve.d);
    if (c.label) {
        c.label.setAttribute('x', String(curve.mid.x));
        c.label.setAttribute('y', String(curve.mid.y - 8));
    }
    c.layer.style.zIndex = c.under ? BENEATH_Z : String(Math.max(depthOf(c.fromWindowId), depthOf(c.toWindowId)));
}
function beginDrag(fromWindowId) {
    const ghost = makeCablePath(true);
    const produces = getOutputProduces(fromWindowId);
    setKind(ghost, produces ?? 'any');
    dragLayer.appendChild(ghost);
    drag = { fromWindowId, ghost, snap: null };
    // Dim the ports this output can't connect to for the duration of the drag.
    for (const inp of getAllInputPorts()) {
        if (inp.windowId !== fromWindowId && !isCompatible(produces, inp.accepts)) {
            inp.el.classList.add('node-port-incompatible');
        }
    }
}
function onCableMove(e) {
    if (!drag)
        return;
    const from = getCenter(drag.fromWindowId, 'output', '');
    if (!from)
        return;
    let tx = e.clientX, ty = e.clientY;
    let snap = null;
    const produces = getOutputProduces(drag.fromWindowId);
    for (const inp of getAllInputPorts()) {
        if (inp.windowId === drag.fromWindowId)
            continue;
        if (!isCompatible(produces, inp.accepts))
            continue;
        const c = getCenter(inp.windowId, 'input', inp.portName);
        if (!c)
            continue;
        if (Math.hypot(e.clientX - c.x, e.clientY - c.y) < 28) {
            tx = c.x;
            ty = c.y;
            snap = { windowId: inp.windowId, portName: inp.portName };
            inp.el.classList.add('node-port-snap');
        }
        else {
            inp.el.classList.remove('node-port-snap');
        }
    }
    if (!snap)
        getAllInputPorts().forEach(i => i.el.classList.remove('node-port-snap'));
    drag.snap = snap;
    drag.ghost.setAttribute('d', bezier(from.x, from.y, tx, ty, !!dockOf(drag.fromWindowId)));
}
function onCableUp(_e) {
    if (!drag)
        return;
    drag.ghost.remove();
    if (drag.snap) {
        const cableId = connect(drag.fromWindowId, drag.snap.windowId, drag.snap.portName);
        addCable(cableId, drag.fromWindowId, drag.snap.windowId, drag.snap.portName);
        _cableChangedCb?.();
    }
    getAllInputPorts().forEach(i => i.el.classList.remove('node-port-snap', 'node-port-incompatible'));
    drag = null;
}
function makeCablePath(isDrag) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('class', isDrag ? 'node-cable node-cable-drag' : 'node-cable');
    p.setAttribute('pointer-events', isDrag ? 'none' : 'stroke');
    p.style.cursor = isDrag ? 'default' : 'pointer';
    return p;
}
/**
 * A cable from (x1, y1) to (x2, y2). It leaves an output going right and
 * enters an input from the left; an end docked on a chip goes up instead.
 */
function cableCurve(x1, y1, x2, y2, fromDocked = false, toDocked = false) {
    const dx = Math.max(Math.abs(x2 - x1) * 0.5, 60);
    const dy = Math.max(Math.abs(y2 - y1) * 0.5, 60);
    const [c1x, c1y] = fromDocked ? [x1, y1 - dy] : [x1 + dx, y1];
    const [c2x, c2y] = toDocked ? [x2, y2 - dy] : [x2 - dx, y2];
    return {
        d: `M ${x1} ${y1} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${x2} ${y2}`,
        mid: { x: (x1 + 3 * c1x + 3 * c2x + x2) / 8, y: (y1 + 3 * c1y + 3 * c2y + y2) / 8 }, // the curve at t = 1/2
    };
}
function bezier(x1, y1, x2, y2, fromDocked = false, toDocked = false) {
    return cableCurve(x1, y1, x2, y2, fromDocked, toDocked).d;
}
// ---------------------------------------------------------------------------
// Plugin def registry
// ---------------------------------------------------------------------------
const defs = new Map();
export function registerDef(pluginName, def) {
    defs.set(pluginName, def);
}
export function getDef(pluginName) {
    return defs.get(pluginName);
}
// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
export function init() {
    cableInit();
}
const pending = new Map();
export function preparePorts(pluginName, def) {
    const p = {
        def,
        pendingHandlers: [],
        emitter: { fn: () => { } },
        windowIdRef: { current: null },
    };
    pending.set(pluginName, p);
    const inputs = {
        on(portName, handler) {
            if (p.windowIdRef.current !== null) {
                registerInputHandler(p.windowIdRef.current, portName, handler);
            }
            else {
                p.pendingHandlers.push({ name: portName, handler });
            }
        },
    };
    const output = {
        emit(data) { p.emitter.fn(data); },
    };
    return { inputs, output };
}
export function hasPending(pluginName) {
    return pending.has(pluginName);
}
export function onWindowCreated(windowId, root, pluginName) {
    const p = pending.get(pluginName);
    if (!p)
        return;
    pending.delete(pluginName);
    const { def, pendingHandlers, emitter, windowIdRef } = p;
    const hasOutput = !!def.output;
    registerNode(windowId, hasOutput);
    windowIdRef.current = windowId;
    for (const { name, handler } of pendingHandlers) {
        registerInputHandler(windowId, name, handler);
    }
    portRegisterWindow(windowId, root, def.inputs ?? [], def.output, () => redrawForWindow(windowId));
    if (hasOutput) {
        getOutputEl(windowId)?.addEventListener('mousedown', (e) => {
            e.stopPropagation();
            beginDrag(windowId);
        });
    }
    // JSON leaves with its declared type, unless the plugin set one itself.
    const jsonType = def.output?.type;
    emitter.fn = (data) => runtimeEmit(windowId, jsonType && data.kind === 'json' && !data.type ? { ...data, type: jsonType } : data);
}
export function onWindowVisible(windowId, visible) {
    portSetWindowVisible(windowId, visible);
    cableSetWindowVisible(windowId, visible);
}
export function onWindowClosed(windowId) {
    for (const c of [...getCablesFrom(windowId), ...getCablesTo(windowId)]) {
        removeCable(c.id);
    }
    unregisterNode(windowId);
    portUnregisterWindow(windowId);
}
/** The cables currently connected. */
export function getCables() {
    return [...cables.values()].map(c => ({
        fromWindowId: c.fromWindowId,
        toWindowId: c.toWindowId,
        toPortName: c.toPortName,
    }));
}
/** Connect a cable (from the synced state; not reported as a user change). */
export function addCableBetween(ends) {
    const cableId = connect(ends.fromWindowId, ends.toWindowId, ends.toPortName);
    addCable(cableId, ends.fromWindowId, ends.toWindowId, ends.toPortName);
}
const sameEnds = (a, b) => a.fromWindowId === b.fromWindowId && a.toWindowId === b.toWindowId && a.toPortName === b.toPortName;
/** Connect a cable as if the person had drawn it: it's reported, so it's kept and synced. `under`: beneath the windows from the start. */
export function connectCable(ends, under = false) {
    if (getCables().some(c => sameEnds(c, ends)))
        return;
    addCableBetween(ends);
    setCableUnder(ends, under);
    _cableChangedCb?.();
}
/** Is this cable drawn beneath the windows? */
export function cableIsUnder(ends) {
    return [...cablePaths.values()].some(c => sameEnds(c, ends) && c.under);
}
/** Disconnect a cable as if the person had clicked it away: it's reported. */
export function disconnectCable(ends) {
    removeCableBetween(ends);
    _cableChangedCb?.();
}
/** Draw a cable beneath every window, or back where cables go (from the synced state). */
export function setCableUnder(ends, under) {
    for (const [id, c] of cablePaths) {
        if (!sameEnds(c, ends) || c.under === under)
            continue;
        c.under = under;
        redrawCable(id);
    }
}
/** Remove a cable (from the synced state; not reported as a user change). */
export function removeCableBetween(ends) {
    for (const [id, c] of cables) {
        if (sameEnds(c, ends)) {
            disconnect(id);
            removeCable(id);
            return;
        }
    }
}
