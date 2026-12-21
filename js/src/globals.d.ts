/*
 * What's there on every page without being imported: htmx, and what a plugin
 * says of itself when it registers (window.noodleos.registerPlugin).
 */

/** htmx, loaded by the page before any of this. */
declare var htmx: any;

interface JsPluginEntry {
  /** The files it's for: those whose type starts with this ("image/"). "" with `ext`: by their ending alone. */
  mime: string;
  /** Also (or instead) the files with one of these endings, lower case, no dot: ['docx', 'csv']. */
  ext?: string[];
  label?: string;
  /**
   * What the entry does: this function, or else opening `url`. `params.url`
   * is where the file's bytes are (`fetch(params.url)`), in whichever storage
   * it's in (`targetId`).
   */
  script?: (params: { filePath: string; fileName: string; mimeType: string; targetId: string; url: string }, ui: any) => void;
  /** Opened in a new tab, with {file_path}, {file_name}, {mime_type}, {download_url} and {share_url} filled in. */
  url?: string;
}

interface JsPluginNodePortDef {
  name: string;
  accepts?: string[];
  /** For JSON: the types this input expects, e.g. ['runner.input'] (none: any JSON). */
  types?: string[];
}

interface JsPluginNodeDef {
  inputs?: JsPluginNodePortDef[];
  /** For JSON, `type` names which JSON it emits, e.g. 'runner.input'. */
  output?: { produces?: string; type?: string };
  run(inputs: any, output: any, ui: any): void;
}

interface JsPluginDef {
  name: string;
  /** What it is, shown in Settings → Plugins. */
  description?: string;
  /** Its icon, wherever it's shown: a boxicons class ("bx-calculator"), or a picture's address (a URL, or a `data:` image). */
  icon?: string;
  contextMenu?: JsPluginEntry[];
  viewer?: JsPluginEntry[];
  toolbar?: JsPluginEntry[];
  node?: JsPluginNodeDef;
  /**
   * Its icon on the Home desktop. A plugin that opens a window (a node, or
   * one with `desktop.run`) has one without asking; `desktop` says what it's
   * called there and what a click does, and `false` keeps it off Home (a
   * window only another plugin opens, like a game's hands).
   */
  desktop?: JsPluginDesktopDef | false;
  /** Kinds of things it can open when something asks (`ui.open(kind, subject)`): see pluginUI.ts. */
  opens?: JsPluginOpener[];
  /** A part of the desktop that's there all the time, not in a window: see desktop/plugins/ambient.ts. */
  ambient?: JsPluginAmbientDef;
  /** The file that registered it (set by the page's loader). */
  _file?: string;
}

interface JsPluginAmbientDef {
  /** Start: with the desktop, and when it's switched on. What it returns (if anything) is called when it stops. */
  run(ui: any): void | (() => void);
}

interface JsPluginOpener {
  /** What it opens, e.g. "plugin-script" (a plugin's code, to edit). */
  kind: string;
  /** How it's named where people choose between openers. */
  label?: string;
  run(subject: any, ui: any): void;
}

interface JsPluginDesktopDef {
  label?: string;
  /** As the plugin's `icon`, which it's used in place of. */
  icon?: string;
  /** The box on Home it starts in, by name ("Games"): tools of one group are put in one box, until someone moves them. */
  group?: string;
  /** `at`: where in the tool to open, when whoever asked said (e.g. a tab's name). */
  run?(ui: any, at?: unknown): void;
}

interface Window {
  noodleos?: {
    _jsPlugins: JsPluginDef[];
    registerPlugin(def: JsPluginDef): void;
    /** Run a plugin file's code; what it registers is that file's (set by the page's loader). */
    _loadPlugin(file: string, source: string): void;
    _currentPluginFile: string | null;
    /** The code of each plugin file as last run, by file. */
    _sources: Record<string, string>;
    /** Load problems the page caught before the app started (see pluginLog.ts). */
    _pluginErrors?: { phase: 'load' | 'register' | 'run'; file?: string; plugin?: string; message: string; stack?: string }[];
    _reportPlugin?(e: { phase: 'load' | 'register' | 'run'; file?: string; plugin?: string; message: string; stack?: string }): void;
  };
}
