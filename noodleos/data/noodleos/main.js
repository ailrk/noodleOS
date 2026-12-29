/*
 * The page: everything is started from here, and what the server says while
 * the page is open (/listen) is handed to whoever it's for.
 */
import './theme.js'; // the light/dark toggle
import * as Client from './lib/client.js';
import * as Cookie from './lib/cookie.js';
import { i18n, tr } from './lib/i18n.js';
import * as Avatar from './ui/avatar.js';
import * as Balloon from './ui/balloon.js';
import * as CodeEditor from './ui/codeEditor.js';
import * as LiveFolder from './ui/liveFolder.js';
import { registerModal } from './ui/modal.js';
import { showNewFileModal, showNewFolderModal } from './ui/shareModal.js';
import * as Sidebar from './ui/sidebar.js';
import Viewer, { serveUrl, setWindowProvider } from './ui/viewer.js';
import * as Wallpaper from './ui/wallpaper.js';
import * as Offline from './ui/offline.js';
import * as WorkspaceStore from './sync/browser.js';
import * as Doc from './sync/doc.js';
import * as Channels from './desktop/windows/channel.js';
import * as NodeGraph from './desktop/windows/nodeGraph.js';
import * as Presence from './desktop/windows/presence.js';
import * as Workspace from './desktop/windows/workspace.js';
import * as Home from './desktop/home/home.js';
import * as Ambient from './desktop/plugins/ambient.js';
import * as PluginInstall from './desktop/plugins/pluginInstall.js';
import * as Plugins from './desktop/plugins/pluginLaunch.js';
import * as PluginList from './desktop/plugins/pluginList.js';
import * as PluginLog from './desktop/plugins/pluginLog.js';
import * as PluginScripts from './desktop/plugins/pluginScripts.js';
import { createPluginUI } from './desktop/plugins/pluginUI.js';
import * as ScriptEditor from './desktop/plugins/scriptEditor.js';
import * as DesktopContextmenu from './desktop/files/contextmenu.js';
import * as DesktopDrag from './desktop/files/drag.js';
import * as Editor from './desktop/files/editor.js';
import * as HomeItems from './desktop/home/homeItems.js';
import * as DesktopScroll from './desktop/files/scroll.js';
import * as DesktopSelected from './desktop/files/selected.js';
import * as DesktopSort from './desktop/files/sort.js';
import * as TargetHealth from './desktop/files/targetHealth.js';
import * as Thumbnails from './desktop/files/thumbnails.js';
import * as DebugPanel from './desktop/debugPanel.js';
import * as StateFile from './desktop/stateFile.js';
import * as SyncDevices from './desktop/syncDevices.js';
import * as Palette from './desktop/palette.js';
import * as MobileCloseSidebar from './mobile/closeSidebar.js';
import * as MobilePanel from './mobile/panel.js';
import * as MobileSelected from './mobile/selected.js';
const balloonWaitTime = 2000;
let display = Cookie.getCookie('display');
// Cookie can be stale when switching between desktop/mobile emulation in DevTools.
// Fall back to DOM: control-panel-btn only exists in the mobile template.
if (display === 'Desktop' && document.getElementById('control-panel-btn')) {
    display = 'Mobile';
}
let evtSource;
let workspaceStore = null;
const taskLabels = new Map();
document.addEventListener('DOMContentLoaded', () => {
    PluginLog.install(); // first: report plugins that failed to load
    PluginLog.onProblem(() => PluginList.render());
    document.body.addEventListener('htmx:afterSettle', () => { PluginList.render(); CodeEditor.enhanceAll(); });
    registerModal();
    Client.init();
    document.body.addEventListener('noodleos:sessionExpired', onSessionExpired);
    document.addEventListener('click', onActionClick);
    LiveFolder.init();
    // The page's text is in the language it was drawn in: when the person picks
    // another (Settings), the page is drawn again whole, so all of it changes.
    const drawnIn = i18n().locale;
    document.body.addEventListener('htmx:afterSettle', () => { if (i18n().locale !== drawnIn)
        location.reload(); });
    Sidebar.init();
    if (display === 'Desktop') {
        Wallpaper.init();
        Avatar.init();
        DesktopContextmenu.register();
        DesktopSelected.register();
        DesktopDrag.register();
        PluginInstall.register();
        TargetHealth.init();
        Palette.init({ openSettings: openSettingsWindow, admin: () => i18n().admin });
        PluginScripts.register();
        ScriptEditor.register();
        Editor.register();
        HomeItems.register();
        DesktopScroll.register();
        DesktopSort.register();
        document.addEventListener('click', closeDropdowns);
        document.addEventListener('htmx:afterSettle', closeMenuAfterRequest);
        document.addEventListener('click', openInPluginOnClick);
        NodeGraph.init();
        patchRegisterPlugin(); // node plugin defs first, so their windows can be reopened
        setWindowProvider((title, winOpts) => {
            // The viewer's window is a node with an output: the file it shows, for whatever is cabled to it.
            const { output } = NodeGraph.preparePorts(Doc.VIEWER_PLUGIN, { output: { produces: 'file' }, run() { } });
            const h = Workspace.openWindow(Doc.VIEWER_PLUGIN, {
                title, width: winOpts?.width ?? 680, height: winOpts?.height ?? 460,
                id: winOpts?.id, x: winOpts?.x, y: winOpts?.y,
            });
            // The viewer's synced state is its location: saved when it navigates here,
            // followed (by this window's own viewer) when another tab or device does.
            const viewerLocation = Workspace.windowState(h.id, Doc.VIEWER_LOCATION_KEY, null);
            return {
                body: h.body,
                root: h.root,
                show() { h.show(); },
                close() { h.close(); },
                addCloseListener(cb) {
                    const prev = h.onClose;
                    h.onClose = () => { prev?.(); cb(); };
                },
                updateState(s) { viewerLocation.set(s); },
                showing(s) {
                    const path = decodeURIComponent(s.path);
                    output.emit({ kind: 'file', value: { path, name: path.split('/').pop() ?? '', mime: s.mime, target: s.targetId, url: serveUrl(s) } });
                },
                onRemoteState(cb) { viewerLocation.subscribe(loc => { if (isCompleteLocation(loc))
                    cb(loc); }); },
            };
        });
        workspaceStore = WorkspaceStore.start(i18n().workspaceDoc);
        Workspace.init(workspaceStore, windowKinds);
        Ambient.start();
        workspaceStore.pull();
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible')
                workspaceStore?.pull();
        });
        Home.mountOn(document.getElementById('home-canvas'));
        Workspace.addHomeListener(Home.renderSidebarSummary);
    }
    if (display === 'Mobile') {
        MobileCloseSidebar.register();
        MobileSelected.register();
        MobilePanel.register();
        DesktopSort.register();
        document.querySelector('#table')?.addEventListener('contextmenu', e => e.preventDefault());
    }
    document.addEventListener('click', openViewerOnClick);
    document.addEventListener('click', e => openEditorOnClick(e, display));
    document.addEventListener('click', openBlankOnClick);
    document.body.addEventListener('htmx:responseError', handleError);
    document.body.addEventListener('htmx:beforeRequest', (e) => {
        const targetIsIndex = e.detail.target?.id === 'index';
        const triggerWantsSpinner = e.detail.elt?.getAttribute('hx-indicator') === '#global-spinner';
        if (!targetIsIndex && !triggerWantsSpinner)
            return;
        document.getElementById('view')?.classList.add('view-loading');
        document.getElementById('global-spinner')?.classList.add('htmx-request');
    });
    const clearViewLoading = () => {
        document.getElementById('view')?.classList.remove('view-loading');
        document.getElementById('global-spinner')?.classList.remove('htmx-request');
    };
    document.body.addEventListener('htmx:afterSwap', clearViewLoading);
    document.body.addEventListener('htmx:responseError', clearViewLoading);
    document.body.addEventListener('htmx:afterSettle', () => {
        if (display === 'Desktop') {
            DesktopScroll.rebind();
            DesktopSelected.collectFromHtml();
            updatePluginToolbarActions();
            patchRegisterPlugin();
            Workspace.rerender();
            Home.mountOn(document.getElementById('home-canvas'));
            Home.renderSidebarSummary();
        }
        showCurrentFolder();
        if (display === 'Desktop')
            initVideoHover();
        Thumbnails.scan();
    });
    document.addEventListener('animationend', (e) => {
        const el = e.target;
        if (e.animationName === 'pastedFlash') {
            el.classList.remove('pasted-new');
        }
    });
    showCurrentFolder();
    if (display === 'Desktop')
        initVideoHover();
    Thumbnails.scan();
});
/** A long path scrolls sideways: keep its end, the current folder, in view. */
function showCurrentFolder() {
    const crumb = document.getElementById('path-breadcrumb');
    if (crumb)
        crumb.scrollLeft = crumb.scrollWidth;
}
/** Home in place of the folder shown, made here: for when there's no server to ask for it (ui/offline.ts). */
function showHomeHere() {
    const view = document.getElementById('view');
    if (!view || !workspaceStore)
        return;
    view.removeAttribute('data-at');
    view.innerHTML = '<div id="home-canvas" class="home-canvas"></div>';
    document.getElementById('tool-bar')?.replaceChildren();
    document.getElementById('control-panel')?.replaceChildren();
    for (const tab of document.querySelectorAll('.target-tab'))
        tab.classList.toggle('current-target', tab.dataset.targetType === 'home');
    Home.mountOn(document.getElementById('home-canvas'));
    Home.renderSidebarSummary();
}
if (window.top === window.self) {
    window.addEventListener('load', () => Offline.watch({ back: () => workspaceStore?.pull(), showHome: showHomeHere }));
}
if ('serviceWorker' in navigator && window.top === window.self) {
    window.addEventListener('load', () => {
        // (From the top, so it answers for the page too. The one that was registered under /static answered for nothing but that: it goes.)
        navigator.serviceWorker.register('/sw.js', { scope: '/' })
            .catch(err => console.error('Service worker registration failed:', err));
        navigator.serviceWorker.getRegistrations()
            .then(all => all.filter(r => new URL(r.scope).pathname !== '/').forEach(r => void r.unregister()))
            .catch(() => { });
    });
}
window.addEventListener('beforeunload', async () => {
    if (Client.isSessionExpired())
        return;
    await Client.noodleosFetch('/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ res: window.innerWidth + 'x' + window.innerHeight }),
    }).catch(() => { });
});
startListenSSE();
function onActionClick(e) {
    const btn = e.target.closest('[data-action]');
    if (!btn)
        return;
    switch (btn.dataset.action) {
        case 'new-folder':
            showNewFolderModal();
            break;
        case 'new-file':
            showNewFileModal();
            break;
        case 'toggle-sidebar':
            handleToggleSidebar();
            break;
        case 'settings-window':
            openSettingsWindow(btn.dataset.at);
            break;
        case 'people-window':
            openPeopleWindow(btn.dataset.at);
            break;
        case 'new-menu':
            DesktopContextmenu.showNewMenu(btn);
            break;
        case 'search-everywhere':
            Palette.open();
            break;
    }
}
/** The Users tool (built in where there are logins: js/plugins/users.js), at a tab of it if said. */
function openPeopleWindow(at) {
    const tool = Plugins.desktopTools().find(t => t.pluginName === 'Users');
    if (tool)
        Plugins.launchTool(tool, at);
}
function handleToggleSidebar() {
    document.getElementById('index')?.classList.toggle('sidebar-collapsed');
    Client.noodleosFetch('/sidebar/toggle');
}
function handleError(e) {
    const xhr = e.detail.xhr;
    const status = xhr.status;
    if (status === 401)
        return; // handled by onSessionExpired
    // (What the server says went wrong is in English: said in the person's language where the catalogue has it.)
    let message = tr(xhr.responseText);
    if (!message) {
        const statusMessages = {
            400: tr('Bad Request'), 401: tr('Unauthorized'), 402: tr('Payment required'),
            403: tr('Forbidden resource'), 404: tr('Resource not found'), 500: tr('Server internal error'),
        };
        message = statusMessages[status] ?? tr('Something went wrong');
    }
    Balloon.pushBalloon({ kind: 'ErrorMsg', msg: `${message} ${status}`, duration: balloonWaitTime });
}
function openViewerOnClick(e) {
    const el = e.target.closest('[data-action="open-viewer"]');
    if (!el)
        return;
    const path = (el.closest('[data-path]') ?? el).dataset.path ?? '';
    if (!path)
        return;
    const row = el.closest('[data-path]') ?? el;
    const targetId = Client.getCurrentTargetId();
    if (targetId)
        new Viewer({ path, mime: row.dataset.mime ?? '', targetId }).show();
}
/** A text file: the editor window on desktop, the editor modal on mobile. */
function openEditorOnClick(e, display) {
    const row = e.target.closest('[data-action="open-editor"]')?.closest('[data-path]');
    const path = row?.dataset.path;
    const targetId = Client.getCurrentTargetId();
    if (!path || !targetId)
        return;
    if (display === 'Desktop') {
        Editor.open({ targetId, path, name: row.dataset.name ?? decodeURIComponent(path).split('/').pop() });
    }
    else {
        htmx.ajax('GET', `/modal/editor?file=${encodeURIComponent(path)}`, { target: '#index', swap: 'beforeend' });
    }
}
/**
 * Opening a file a plugin has a viewer for: the plugin opens it, not us. Listens
 * before the handlers below, and keeps the click from them.
 */
function openInPluginOnClick(e) {
    const el = e.target.closest('[data-action="open-viewer"], [data-action="open-editor"], [data-action="open-blank"], [data-action="open-file"]');
    const row = el?.closest('[data-path]');
    const open = row && Plugins.viewerFor(fileOf(row));
    if (!open)
        return;
    e.stopImmediatePropagation();
    open();
}
function openBlankOnClick(e) {
    const el = e.target.closest('[data-action="open-blank"]');
    if (!el)
        return;
    const path = (el.closest('[data-path]') ?? el).dataset.path ?? '';
    if (path) {
        const targetId = Client.getCurrentTargetId();
        const targetParam = targetId ? `&target=${encodeURIComponent(targetId)}` : '';
        window.open(`/serve?file=${path}${targetParam}`, '_blank');
    }
}
function initVideoHover() {
    document.querySelectorAll('video.thumbnail-video').forEach(video => {
        if (video._hoverInited)
            return;
        video._hoverInited = true;
        const thumb = video.closest('.thumbnail');
        if (!thumb)
            return;
        thumb.addEventListener('mouseenter', () => { video.play().catch(() => { }); });
        thumb.addEventListener('mouseleave', () => { video.pause(); video.currentTime = 0; });
    });
}
/**
 * A request is done: the menu it was asked from closes, and so does a menu
 * whose page was drawn again under it. Not for what the page fetches by
 * itself (a storage's usage, the folder shown again): that would close a menu
 * the person has just opened.
 */
function closeMenuAfterRequest(e) {
    const from = e.detail?.requestConfig?.elt;
    const drawn = e.target;
    if (from === document.body)
        return; // (asked by the page, not by anyone)
    if (from?.closest?.('#contextmenu') || drawn?.id === 'index' || drawn?.id === 'view')
        closeDropdowns(null);
}
function closeDropdowns(e) {
    const target = e?.target;
    if (target?.matches('.dropdown *') || target?.matches('.dropdown-content *'))
        return;
    document.getElementById('contextmenu')?.dispatchEvent(new Event('Close'));
    const table = document.getElementById('table');
    if (table)
        table.style.pointerEvents = 'auto';
}
function htmxProcessOOB(data) {
    if (data.htmxResponse) {
        htmx.swap(document.body, data.htmxResponse, { swapStyle: 'none' });
    }
}
/** The toolbar: a button for each plugin entry that takes the one selected file. */
function updatePluginToolbarActions() {
    const container = document.getElementById('plugin-toolbar-actions');
    if (!container)
        return;
    const files = Array.from(document.querySelectorAll('#table .table-item.selected'))
        .filter(el => el.dataset.ftype !== 'dir');
    container.replaceChildren();
    if (files.length !== 1)
        return;
    for (const entry of Plugins.toolbarEntries(fileOf(files[0]))) {
        const btn = document.createElement('button');
        btn.className = 'btn btn-control plugin-toolbar-btn';
        btn.textContent = entry.label;
        btn.addEventListener('click', entry.run);
        container.appendChild(btn);
    }
}
/** A file's row, as plugins are told about it. */
function fileOf(row) {
    return Plugins.fileParams(Client.getCurrentTargetId() ?? '', row.dataset.path ?? '', row.dataset.name ?? '', row.dataset.mime ?? '');
}
// ---------------------------------------------------------------------------
// Reopening synced windows (see desktop/windows/workspace.ts)
// ---------------------------------------------------------------------------
const windowKinds = {
    canReopen: pluginName => pluginName === Doc.VIEWER_PLUGIN || pluginName === Editor.EDITOR_PLUGIN || NodeGraph.getDef(pluginName) !== undefined,
    reopen: win => win.meta.pluginName === Doc.VIEWER_PLUGIN ? reopenViewerWindow(win)
        : win.meta.pluginName === Editor.EDITOR_PLUGIN ? Editor.reopen({ id: win.id, title: win.meta.title, ...win.geometry })
            : reopenNodeWindow(win),
};
/** Run the node plugin again, with its window opened at the saved id and geometry. */
function reopenNodeWindow(win) {
    const pluginName = win.meta.pluginName;
    const def = NodeGraph.getDef(pluginName);
    if (!def)
        return;
    const { inputs, output } = NodeGraph.preparePorts(pluginName, def);
    PluginLog.guard(pluginName, () => def.run(inputs, output, createPluginUI(pluginName, { id: win.id, title: win.meta.title, ...win.geometry })));
}
function reopenViewerWindow(win) {
    if (!workspaceStore)
        return;
    const loc = Doc.getWindowState(workspaceStore.doc(), win.id, Doc.VIEWER_LOCATION_KEY);
    if (!isCompleteLocation(loc))
        return; // saved by an older version without target or type
    const v = new Viewer(loc);
    v.setWinOpts({ id: win.id, ...win.geometry });
    v.show();
}
function isCompleteLocation(loc) {
    const l = loc;
    return !!l && typeof l.path === 'string' && typeof l.mime === 'string' && typeof l.targetId === 'string' && !!l.targetId;
}
// Wrap window.noodleos.registerPlugin so node defs are picked up automatically
// each time plugins are (re-)registered: once a page, and again when their code
// changes (UpdatePlugins swaps #noodleos-plugins). A definition that can't work
// is reported and left out.
const checkedPlugins = new WeakSet();
function acceptPlugin(def) {
    if (def && typeof def === 'object') {
        if (checkedPlugins.has(def))
            return true;
        checkedPlugins.add(def);
    }
    const problem = PluginLog.checkDef(def);
    if (problem) {
        PluginLog.report({ phase: 'register', plugin: def?.name, file: def?._file, message: problem });
        return false;
    }
    if (def.node)
        NodeGraph.registerDef(def.name, def.node);
    // (Once whatever is registering it is done: a file may register several.)
    if (def.ambient)
        queueMicrotask(() => Ambient.sync());
    return true;
}
let homeRefresh = 0;
/** Plugins were registered (the page's own, or ones that came while it was up, installed just now): Home shows their icons. */
function pluginsCame() {
    clearTimeout(homeRefresh);
    homeRefresh = window.setTimeout(() => Home.refresh(), 50);
}
function patchRegisterPlugin() {
    const fh = window.noodleos;
    if (!fh)
        return;
    // Already loaded by the page (before this ran): keep the usable ones.
    fh._jsPlugins = fh._jsPlugins.filter(acceptPlugin);
    fh.registerPlugin = (def) => {
        // As the page's loader does: what a file registers is that file's.
        if (def && typeof def === 'object')
            def._file = fh._currentPluginFile ?? undefined;
        if (!acceptPlugin(def))
            return;
        fh._jsPlugins.push(def);
        pluginsCame();
    };
    pluginsCame();
}
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Session expiry
// ---------------------------------------------------------------------------
// Fired once (see Client.markSessionExpired) on the first 401. Stop everything
// that talks to the server, freeze workspace sync so nothing stale gets saved
// or pushed, and cover the page with a notice that leads back to /login.
function onSessionExpired() {
    stopListenSSE();
    workspaceStore?.suspend();
    // Only where someone was logged in: the desktop. A share link's pages are
    // for whoever has the link, who never was, and has nothing to log back in to
    // (the notice would sit on top of the passcode they're asked for).
    if (document.getElementById('index'))
        showSessionExpiredNotice();
}
function showSessionExpiredNotice() {
    if (document.getElementById('session-expired-modal'))
        return;
    const t = i18n();
    const modal = document.createElement('div');
    modal.id = 'session-expired-modal';
    modal.className = 'modal';
    modal.innerHTML = `
    <div class="modal-content session-expired-content">
      <div class="modal-title-bar"><span></span></div>
      <p class="session-expired-body"></p>
      <div class="session-expired-actions">
        <button type="button" class="btn btn-accent"></button>
      </div>
    </div>`;
    modal.querySelector('.modal-title-bar span').textContent = t.session_expired_title;
    modal.querySelector('.session-expired-body').textContent = t.session_expired_body;
    const btn = modal.querySelector('button');
    btn.textContent = t.session_expired_login;
    btn.addEventListener('click', () => { window.location.href = '/login'; });
    document.body.appendChild(modal);
    btn.focus();
}
// EventSource retries by itself on network errors. It gives up (CLOSED) on a
// non-200 response, and it can't tell us the status. So when it gives up, ask
// /listen once with fetch: a 401 means the session is gone (noodleosFetch flags
// it), anything else means try again later.
let _sseReconnectTimer = null;
function scheduleSSEReconnect(delayMs) {
    if (_sseReconnectTimer || Client.isSessionExpired())
        return;
    _sseReconnectTimer = setTimeout(async () => {
        _sseReconnectTimer = null;
        const ac = new AbortController();
        try {
            const res = await Client.noodleosFetch('/listen', { signal: ac.signal, headers: { Accept: 'text/event-stream' } });
            if (res.ok)
                startListenSSE();
            else if (res.status !== 401)
                scheduleSSEReconnect(Math.min(delayMs * 2, 30000));
        }
        catch {
            scheduleSSEReconnect(Math.min(delayMs * 2, 30000));
        }
        finally {
            ac.abort(); // we only wanted the status; drop the probe stream
        }
    }, delayMs);
}
function stopListenSSE() {
    evtSource?.close();
    evtSource = null;
    if (_sseReconnectTimer) {
        clearTimeout(_sseReconnectTimer);
        _sseReconnectTimer = null;
    }
}
function startListenSSE() {
    if (Client.isSessionExpired())
        return;
    if (evtSource && evtSource.readyState !== EventSource.CLOSED)
        return;
    evtSource = new EventSource('/listen');
    // Nothing sent before this reaches the page (NoodleOS.Notification.Notifier): it catches up.
    evtSource.onopen = () => LiveFolder.listening();
    evtSource.onerror = () => {
        if (evtSource?.readyState === EventSource.CLOSED) {
            evtSource = null;
            scheduleSSEReconnect(3000);
        }
    };
    evtSource.onmessage = event => {
        console.log('New update:', JSON.parse(event.data));
    };
    evtSource.addEventListener('Pong', () => console.log('pong'));
    evtSource.addEventListener('TaskCompleted', e => {
        const data = JSON.parse(e.data);
        const label = taskLabels.get(data.taskId) ?? tr('Task');
        taskLabels.delete(data.taskId);
        htmxProcessOOB(data);
        Balloon.deleteLongLivedBalloon(data.taskId);
        Balloon.pushBalloon({ kind: 'InfoMsg', msg: `${label} complete`, duration: 3000 });
    });
    evtSource.addEventListener('TaskFailed', e => {
        const data = JSON.parse(e.data);
        const label = taskLabels.get(data.taskId) ?? tr('Task');
        taskLabels.delete(data.taskId);
        htmxProcessOOB(data);
        Balloon.deleteLongLivedBalloon(data.taskId);
        Balloon.pushBalloon({ kind: 'ErrorMsg', msg: `${label} failed`, duration: 5000 });
    });
    evtSource.addEventListener('DeleteProgressed', e => {
        const data = JSON.parse(e.data);
        taskLabels.set(data.taskId, 'Delete');
        htmxProcessOOB(data);
        Balloon.pushBalloon({ kind: 'ProgressedMsg', msg: tr('Deleting'), taskId: data.taskId, progress: data.progress });
    });
    evtSource.addEventListener('PasteProgressed', e => {
        const data = JSON.parse(e.data);
        taskLabels.set(data.taskId, 'Paste');
        htmxProcessOOB(data);
        Balloon.pushBalloon({ kind: 'ProgressedMsg', msg: tr('Pasting'), taskId: data.taskId, progress: data.progress });
    });
    evtSource.addEventListener('MoveProgressed', e => {
        const data = JSON.parse(e.data);
        taskLabels.set(data.taskId, 'Move');
        htmxProcessOOB(data);
        Balloon.pushBalloon({ kind: 'ProgressedMsg', msg: tr('Moving'), taskId: data.taskId, progress: data.progress });
    });
    evtSource.addEventListener('UploadProgressed', e => {
        const data = JSON.parse(e.data);
        taskLabels.set(data.taskId, 'Upload');
        htmxProcessOOB(data);
        Balloon.pushBalloon({ kind: 'ProgressedMsg', msg: tr('Uploading'), taskId: data.taskId, progress: data.progress });
    });
    evtSource.addEventListener('WorkspaceStateChanged', e => {
        const data = JSON.parse(e.data);
        workspaceStore?.fromServer(data.state);
    });
    // This user's desktop is now another document (they entered a room, or
    // left one): load it.
    evtSource.addEventListener('WorkspaceMoved', () => location.reload());
    // The plugins added in Settings changed, here or from another page: run them as they are now.
    evtSource.addEventListener('PluginsChanged', () => {
        void htmx.ajax('GET', '/plugins', { target: '#index', swap: 'none' });
    });
    // The folder on screen isn't what it was (see liveFolder.ts).
    evtSource.addEventListener('FolderChanged', e => {
        LiveFolder.changed(JSON.parse(e.data).at);
    });
    // Someone else in the workspace moved (see desktop/windows/presence.ts).
    evtSource.addEventListener('PresenceChanged', e => {
        Presence.fromServer(JSON.parse(e.data).peers);
    });
    // Someone said something (see desktop/windows/channel.ts).
    evtSource.addEventListener('Said', e => {
        Channels.fromServer(JSON.parse(e.data));
    });
}
let settingsWindowId = null;
/** Forget the workspace this browser keeps; nothing may write it back meanwhile. */
async function clearWorkspace() {
    workspaceStore?.suspend();
    await workspaceStore?.clearStorage();
}
/**
 * Settings, in a window of its own (local to this tab). Opening it again brings
 * the open one to the front. The panel comes from the server; htmx.ajax swaps
 * it in, so the usual after-swap setup (plugin editors, toggles) runs. Its
 * Debug tab is drawn here (desktop/debugPanel.ts).
 */
function openSettingsWindow(tab) {
    // The tab asked for, if there is one (an admin's tab isn't there for anyone else).
    const choose = (body) => {
        const radio = tab ? body.querySelector(`#settings-tab-${CSS.escape(tab)}`) : null;
        if (!radio || radio.checked)
            return;
        radio.checked = true;
        radio.dispatchEvent(new Event('change', { bubbles: true }));
    };
    if (settingsWindowId) {
        Workspace.focusWindow(settingsWindowId);
        const open = Workspace.windowHandle(settingsWindowId);
        if (open)
            choose(open.body);
        return;
    }
    const handle = Workspace.openWindow('__settings__', { title: tr('Settings'), width: 720, height: 640, transient: true });
    handle.body.classList.add('settings-window-body');
    settingsWindowId = handle.id;
    let stopDebug = () => { };
    const prevOnClose = handle.onClose;
    handle.onClose = () => { settingsWindowId = null; stopDebug(); prevOnClose?.(); };
    handle.show();
    htmx.ajax('GET', '/settings', { target: handle.body, swap: 'innerHTML' }).then(() => {
        PluginList.render();
        choose(handle.body);
        const debug = handle.body.querySelector('#settings-debug');
        if (debug)
            stopDebug = DebugPanel.mount(debug, { clearWorkspace });
        const state = handle.body.querySelector('#settings-state');
        if (state)
            StateFile.mount(state);
        const synced = handle.body.querySelector('#settings-sync');
        if (synced)
            SyncDevices.mount(synced);
    });
}
