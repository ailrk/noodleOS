/*
 * A workspace as the others see it, and where it's set up.
 *
 *   preview    a small picture of a workspace: its windows where they stand.
 *   islands    a workspace that has been given inputs or outputs shows them
 *              at the top of the screen, on a little island with its name:
 *              on every other workspace, to be cabled to from there (into
 *              its inputs, out of its outputs); and on itself, the other way
 *              round, for its own windows (an input is where what was sent
 *              in comes out, an output where what's to leave goes in). So a
 *              workspace is a node among the others' nodes, made of its own.
 *              The ends cables leave from are on an island's left, as a
 *              window's inputs are on its left: a cable starts from the left.
 *              An island is slid along the top to where it's wanted, on each
 *              workspace apart.
 *   settings   the window a workspace's name and its inputs and outputs are
 *              set in.
 *
 * The inputs and outputs are kept with the workspace (WorkspaceFields.io),
 * and the cables to them are cables like any other: their end is the
 * workspace (Doc.workspaceNodeId) in place of a window. Passing things
 * through is the node graph's doing (a panel: NodeGraph.setPanel).
 */
import { tr } from '../../lib/i18n.js';
import * as Doc from '../../sync/doc.js';
import * as NodeGraph from './nodeGraph.js';
const KINDS = ['any', 'file', 'text', 'json', 'buffer', 'stream', 'signal'];
const NO_IO = { inputs: [], outputs: [] };
function el(tag, className = '', ...children) {
    const e = document.createElement(tag);
    if (className)
        e.className = className;
    e.append(...children);
    return e;
}
// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------
/** A workspace in small: its open windows, each where it stands on the screen. */
export function preview(doc, workspaceId) {
    const box = el('span', 'noodleos-ws-preview');
    const part = (v, of) => Math.max(0, Math.min(100, v / Math.max(1, of) * 100)) + '%';
    for (const win of Doc.visibleWindows(doc)) {
        if (win.meta.workspaceId !== workspaceId || win.minimized)
            continue;
        const g = win.geometry, small = el('span', 'noodleos-ws-preview-window');
        small.style.left = part(g.x, innerWidth);
        small.style.top = part(g.y, innerHeight);
        small.style.width = part(g.width, innerWidth);
        small.style.height = part(g.height, innerHeight);
        box.append(small);
    }
    return box;
}
// ---------------------------------------------------------------------------
// Islands
// ---------------------------------------------------------------------------
let bar = null;
let drawn = '';
const shownAsPanels = new Set();
/**
 * The islands of the workspaces that have inputs or outputs, as they're seen
 * from the workspace shown (`activeId`). `settings`: what a right click on
 * an island opens.
 */
export function renderIslands(doc, activeId, settings) {
    const having = Doc.live(doc, 'workspaces').filter(ws => (ws.io?.inputs.length ?? 0) + (ws.io?.outputs.length ?? 0) > 0);
    const now = JSON.stringify([activeId, having.map(ws => [ws.id, ws.name, ws.io])]);
    if (now === drawn)
        return;
    drawn = now;
    bar ??= document.body.appendChild(el('div', 'noodleos-ws-islands'));
    bar.replaceChildren();
    for (const id of [...shownAsPanels])
        if (!having.some(ws => ws.id === id)) {
            NodeGraph.removePanel(Doc.workspaceNodeId(id));
            shownAsPanels.delete(id);
        }
    const panels = having.map(ws => {
        const here = ws.id === activeId, ports = [];
        const ends = (side, list) => el('span', 'noodleos-ws-island-ports', ...list.map(p => {
            const on = el('span', 'noodleos-ws-island-port', p.name);
            const name = Doc.workspacePortName(side, p.name), kind = p.kind === 'any' ? undefined : p.kind;
            // Each has two ends, one seen at a time: from another workspace an input is cabled into and an output from; from inside, the other way round.
            ports.push({ side: side === 'in' ? 'input' : 'output', name, kind, on, shown: !here }, { side: side === 'in' ? 'output' : 'input', name, kind, on, shown: here });
            return on;
        }));
        const icon = el('i', here ? 'bx bx-log-in-circle' : 'bx bx-layer');
        const ins = ends('in', ws.io.inputs), outs = ends('out', ws.io.outputs), name = el('span', 'noodleos-ws-island-name', icon, ws.name);
        // (What's cabled from is on the left: from outside that's its outputs, from inside what came in.)
        const island = el('div', 'noodleos-ws-island' + (here ? ' is-here' : ''), ...(here ? [ins, name, outs] : [outs, name, ins]));
        island.title = here
            ? tr('This workspace\'s inputs and outputs: what comes in is cabled from here to its windows, and what\'s to go out from them to here')
            : tr('The workspace "{name}": cable into its inputs, and from its outputs', { name: ws.name });
        island.addEventListener('contextmenu', e => { e.preventDefault(); settings(ws.id); });
        bar.append(island);
        return { id: ws.id, island, ports };
    });
    // (Once they're all there: where one stands depends on the others.)
    for (const { id, island, ports } of panels) {
        makeSlidable(island, id, activeId);
        NodeGraph.setPanel(Doc.workspaceNodeId(id), ports);
        shownAsPanels.add(id);
    }
}
/** How far each island has been slid from where it would stand, on each workspace it's seen from (what's in the way differs): this person's, on this device. */
const SLID_KEY = 'noodleos.islandsSlid';
const slid = (() => {
    try {
        return JSON.parse(localStorage.getItem(SLID_KEY) ?? '{}');
    }
    catch {
        return {};
    }
})();
/** An island is slid along the top of the screen by dragging it, and stays where it's left. */
function makeSlidable(island, workspaceId, seenFrom) {
    const key = `${seenFrom}/${workspaceId}`;
    /** Put it `x` from where it would stand, kept on the screen; its ports and cables go with it. */
    const put = (x) => {
        const rect = island.getBoundingClientRect(), home = rect.left - (parseFloat(island.style.translate) || 0);
        const at = Math.round(Math.max(-home, Math.min(innerWidth - rect.width - home, x)));
        island.style.translate = at ? `${at}px` : '';
        NodeGraph.relayout(Doc.workspaceNodeId(workspaceId));
        return at;
    };
    put(slid[key] ?? 0);
    island.addEventListener('pointerdown', down => {
        if (down.button !== 0)
            return;
        const from = down.clientX - (slid[key] ?? 0);
        const move = (e) => { slid[key] = put(e.clientX - from); };
        const done = () => {
            island.removeEventListener('pointermove', move);
            try {
                localStorage.setItem(SLID_KEY, JSON.stringify(slid));
            }
            catch { /* private mode: until the page goes */ }
        };
        island.setPointerCapture(down.pointerId);
        island.addEventListener('pointermove', move);
        island.addEventListener('pointerup', done, { once: true });
        island.addEventListener('pointercancel', done, { once: true });
    });
}
// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
const settingsOpen = new Map();
/** The window a workspace is set up in: its name, its inputs and its outputs. `open` makes the window. */
export function openSettings(store, workspaceId, open) {
    const already = settingsOpen.get(workspaceId);
    if (already) {
        already.restore();
        return;
    }
    const ws = () => Doc.get(store.doc(), 'workspaces', workspaceId);
    if (!ws())
        return;
    const win = open(tr('Workspace settings'));
    settingsOpen.set(workspaceId, win);
    const closed = win.onClose;
    win.onClose = () => { settingsOpen.delete(workspaceId); closed?.(); };
    /** The inputs and outputs as given; the cables to the ends that are no longer there go with them. */
    const save = (io) => {
        const node = Doc.workspaceNodeId(workspaceId);
        const names = new Set([...io.inputs.map(p => Doc.workspacePortName('in', p.name)), ...io.outputs.map(p => Doc.workspacePortName('out', p.name))]);
        store.edit((doc, stamp) => {
            doc = Doc.update(doc, 'workspaces', workspaceId, 'io', io, stamp);
            for (const c of Doc.live(doc, 'cables')) {
                const gone = (c.ends.fromWindowId === node && !names.has(c.ends.fromPortName ?? '')) || (c.ends.toWindowId === node && !names.has(c.ends.toPortName));
                if (gone)
                    doc = Doc.remove(doc, 'cables', c.id, stamp);
            }
            return doc;
        });
        draw();
    };
    const name = el('input', 'form-control');
    name.setAttribute('aria-label', tr('Name'));
    name.addEventListener('change', () => {
        const wanted = name.value.trim();
        if (wanted && wanted !== ws()?.name)
            store.edit((doc, stamp) => Doc.update(doc, 'workspaces', workspaceId, 'name', wanted, stamp));
        name.value = ws()?.name ?? '';
    });
    const lists = el('div', 'noodleos-ws-settings-lists');
    /** One side's ports: a name and a kind each, one more added at the end. */
    const side = (which, title, about, add) => {
        const io = ws()?.io ?? NO_IO, list = io[which];
        const change = (next) => save({ ...io, [which]: next });
        const rows = list.map((port, i) => {
            const called = el('input', 'form-control');
            called.value = port.name;
            called.setAttribute('aria-label', tr('Name'));
            called.addEventListener('change', () => {
                const wanted = called.value.trim();
                // (A name is how its cables know it: it's not empty, and no two of a side share one.)
                if (!wanted || list.some((p, j) => j !== i && p.name === wanted)) {
                    called.value = port.name;
                    return;
                }
                change(list.map((p, j) => j === i ? { ...p, name: wanted } : p));
            });
            const kind = el('select', 'form-control', ...KINDS.map(k => { const o = el('option', '', k === 'any' ? tr('anything') : k); o.value = k; return o; }));
            kind.value = port.kind;
            kind.setAttribute('aria-label', tr('What it carries'));
            kind.addEventListener('change', () => change(list.map((p, j) => j === i ? { ...p, kind: kind.value } : p)));
            const remove = el('button', 'btn btn-sm', el('i', 'bx bx-x'));
            remove.title = tr('Take it away');
            remove.setAttribute('aria-label', remove.title);
            remove.addEventListener('click', () => change(list.filter((_, j) => j !== i)));
            return el('div', 'noodleos-ws-settings-port', called, kind, remove);
        });
        const more = el('button', 'btn btn-sm', el('i', 'bx bx-plus'), ' ' + add);
        more.addEventListener('click', () => {
            let n = list.length + 1;
            while (list.some(p => p.name === `${which === 'inputs' ? 'in' : 'out'} ${n}`))
                n++;
            change([...list, { name: `${which === 'inputs' ? 'in' : 'out'} ${n}`, kind: 'any' }]);
        });
        return el('section', '', el('h3', '', title), el('p', '', about), ...rows, more);
    };
    const draw = () => {
        name.value = ws()?.name ?? '';
        lists.replaceChildren(side('inputs', tr('Inputs'), tr('What other workspaces can send in. Inside, it comes out at the top of the screen, to be cabled to this workspace\'s windows.'), tr('Add an input')), side('outputs', tr('Outputs'), tr('What this workspace gives the others. Inside, its windows are cabled to it at the top of the screen.'), tr('Add an output')));
    };
    const label = el('label', 'noodleos-ws-settings-name', el('span', '', tr('Name')), name);
    win.body.append(el('div', 'noodleos-ws-settings', label, lists));
    draw();
    win.show();
}
