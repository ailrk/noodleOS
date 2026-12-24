/*
 * Running plugins, and the plugins' entries as the desktop sees them.
 *
 * Plugins are JavaScript that registered itself (`window.noodleos._jsPlugins`).
 * Each entry says what it acts on:
 *
 *   - a file entry (mime = "image/", ...): in the menu of a matching file, or
 *     in the toolbar while one is selected
 *   - a viewer entry: what opening a matching file does, instead of ours
 *   - a space entry (mime = ""): in the menu of an empty spot; it isn't about
 *     any file.
 *   - a desktop tool: an icon on the Home desktop. That's where a plugin
 *     that opens a window is, unless it says otherwise (`desktop: false`):
 *     menus are for what acts on the thing clicked. A tool that isn't a node
 *     has one instance: a click focuses its open window if there is one.
 *     A node opens another each time (several are cabled together).
 */

import { tr } from '../../lib/i18n.js';
import * as Client from '../../lib/client.js';
import * as Workspace from '../windows/workspace.js';
import { createPluginUI } from './pluginUI.js';
import * as NodeGraph from '../windows/nodeGraph.js';
import * as PluginLog from './pluginLog.js';
import { FOLDER, currentFolder } from './folder.js';

/** The file an entry runs on; empty for a space entry or a desktop tool. `url`: where its bytes are served. */
export interface FileParams { filePath: string; fileName: string; mimeType: string; targetId: string; url: string }
const NO_FILE: FileParams = { filePath: '', fileName: '', mimeType: '', targetId: '', url: '' };

/** A file in a storage, as entries are given it. */
export function fileParams(targetId: string, filePath: string, fileName: string, mimeType: string): FileParams {
  return { filePath, fileName, mimeType, targetId, url: `/serve?file=${encodeURIComponent(filePath)}&target=${encodeURIComponent(targetId)}` };
}

export { FOLDER } from './folder.js';

/** The folder the file view shows, as entries are given a file. Null where none is shown (Home). */
function folderParams(): FileParams | null {
  const here = currentFolder();
  return here && { filePath: here.path, fileName: here.name, mimeType: FOLDER, targetId: here.targetId, url: '' };
}

/** Is an entry for this file? By its type's start, or by its name's ending. */
function isFor(e: JsPluginEntry, file: FileParams): boolean {
  const ending = file.fileName.includes('.') ? file.fileName.split('.').pop()!.toLowerCase() : '';
  return (e.mime !== '' && file.mimeType.startsWith(e.mime)) || (e.ext ?? []).includes(ending);
}

/** A menu entry, ready to run. */
export interface PluginEntry { label: string; icon: string; run(): void }

/** A desktop tool. `key` identifies it in the workspace doc (its icon position). */
export interface DesktopTool { key: string; pluginName: string; label: string; icon: string; /** A node: each launch opens another. */ node: boolean; /** The box on Home it starts in. */ group?: string; run(at?: unknown): void }

/**
 * The plugins, those someone added before those that come with noodleOS
 * (which are run first, for the others to build on): so a file is opened by
 * an added viewer where there is one, and its entries are first in a menu.
 */
export function jsPlugins(): JsPluginDef[] {
  const all = window.noodleos?._jsPlugins ?? [];
  const builtIn = (p: JsPluginDef) => p._file?.endsWith('(built in)') ?? false;
  return [...all.filter(p => !builtIn(p)), ...all.filter(builtIn)];
}

/**
 * The menu entries for a file, or for an empty spot (file = null). An entry
 * with an empty mime belongs to empty spots only, and is given the folder.
 */
export function menuEntries(file: FileParams | null): PluginEntry[] {
  const matches = (e: JsPluginEntry) => file ? isFor(e, file) : e.mime === '' && !e.ext;
  // (An empty spot's entries are given the folder it's in.)
  const params  = file ?? folderParams() ?? NO_FILE;
  const out: PluginEntry[] = [];

  for (const plugin of jsPlugins()) {
    for (const e of plugin.contextMenu ?? []) {
      if (matches(e)) out.push({ label: e.label ?? plugin.name, icon: plugin.icon ?? 'bx-link-external', run: () => runJsEntry(plugin.name, e, params) });
    }
  }
  return out;
}

/** The toolbar buttons for the selected file. */
export function toolbarEntries(file: FileParams): PluginEntry[] {
  return jsPlugins().flatMap(plugin => (plugin.toolbar ?? [])
    .filter(e => isFor(e, file))
    .map(e => ({ label: e.label ?? plugin.name, icon: plugin.icon ?? 'bx-link-external', run: () => runJsEntry(plugin.name, e, file) })));
}

/** What opens this file, if a plugin says it does (the first one that does). */
export function viewerFor(file: FileParams): (() => void) | null {
  for (const plugin of jsPlugins()) {
    const e = (plugin.viewer ?? []).find(v => isFor(v, file));
    if (e) return () => runJsEntry(plugin.name, e, file);
  }
  return null;
}

/** Every desktop tool declared by a plugin. */
export function desktopTools(): DesktopTool[] {
  const out: DesktopTool[] = [];
  for (const plugin of jsPlugins()) {
    if (plugin.desktop === false) continue;
    const d = plugin.desktop ?? {};
    const run = d.run ? (at?: unknown) => { PluginLog.guard(plugin.name, () => d.run!(createPluginUI(plugin.name), at)); }
              : plugin.node ? () => runNode(plugin.name)
              : null;
    if (!run) continue;   // nothing of it opens a window: it has no place on Home
    // (A plugin's name, in the person's language where the catalogue has it: the built-in tools' are there.)
    const label = tr(d.label ?? plugin.name);
    out.push({ key: `${plugin.name}/${label}`, pluginName: plugin.name, label, icon: d.icon ?? plugin.icon ?? (plugin.node ? 'bx-network-chart' : 'bx-wrench'), node: !!plugin.node && !d.run, group: d.group ? tr(d.group) : undefined, run });
  }
  return out;
}

/**
 * Launch a desktop tool, or bring its open window to the front. `at` says
 * where in it to open (a tab's name, say): the tool's `run(ui, at)` gets it,
 * or, if its window is open already, that window's `onLaunch(at)`.
 */
export function launchTool(tool: DesktopTool, at?: unknown): void {
  const open = tool.node ? null : Workspace.findPluginWindow(tool.pluginName);
  if (!open) { tool.run(at); return; }
  Workspace.focusWindow(open);
  if (at !== undefined) PluginLog.guard(tool.pluginName, () => Workspace.windowHandle(open)?.onLaunch?.(at));
}

// ---------------------------------------------------------------------------

/** A {share_url} needs a public link to the file: reuse one, or ask to create it. */
function openUrl(template: string, params: FileParams): void {
  if (template.includes('{share_url}') && params.filePath) openWithShare(template, params);
  else window.open(substituteUrl(template, params, ''), '_blank');
}

async function openWithShare(template: string, params: FileParams): Promise<void> {
  const enc = encodeURIComponent(params.filePath);
  const lookupRes = await Client.noodleosFetch(`/share/for-file?file=${enc}`);
  let hash: string;
  if (lookupRes.ok) {
    hash = await lookupRes.text();
  } else {
    if (!confirm(`"${params.fileName}" is not shared. Create a public share link to open it in this app?`)) return;
    const createRes = await Client.noodleosFetch(`/share/auto?file=${enc}`, { method: 'POST' });
    if (!createRes.ok) { alert(tr('Failed to create share link.')); return; }
    hash = await createRes.text();
  }
  const shareUrl = `${window.location.origin}/s/${hash}/file?file=${enc}`;
  window.open(substituteUrl(template, params, shareUrl), '_blank');
}

function runJsEntry(pluginName: string, e: JsPluginEntry, params: FileParams): void {
  const script = e.script;
  if (typeof script === 'function') PluginLog.guard(pluginName, () => script(params, createPluginUI(pluginName)));
  else if (e.url) openUrl(e.url, params);
}

function runNode(pluginName: string): void {
  const def = NodeGraph.getDef(pluginName);
  if (!def) return;
  const { inputs, output } = NodeGraph.preparePorts(pluginName, def);
  PluginLog.guard(pluginName, () => def.run(inputs, output, createPluginUI(pluginName)));
}

function substituteUrl(template: string, params: FileParams, shareUrl: string): string {
  const downloadUrl = `${window.location.origin}/download?file=${encodeURIComponent(params.filePath)}`;
  return template
    .replace(/\{download_url\}/g, encodeURIComponent(downloadUrl))
    .replace(/\{file_path\}/g, encodeURIComponent(params.filePath))
    .replace(/\{file_name\}/g, encodeURIComponent(params.fileName))
    .replace(/\{mime_type\}/g, encodeURIComponent(params.mimeType))
    .replace(/\{share_url\}/g, encodeURIComponent(shareUrl));
}
