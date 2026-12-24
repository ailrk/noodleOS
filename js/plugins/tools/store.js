// Plugin Store: browse the plugin stores this noodleOS knows of (its
// config's `plugin_store`), and install from them.
//
// A store is another site (noodleos-plugin-store serves one from a folder). Its own
// page is shown here, in a frame that can't reach noodleOS: all it can do is
// ask, with a message, for a plugin to be installed. Installing is noodleOS's
// to do, and an admin's to allow: the plugin's file is fetched from the
// store, checked against the size and SHA-256 the store gave for it, and
// added like one typed into Settings → Plugins, after a yes from the person.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  const MOST = 1000000;      // the server's limit for a plugin's code
  const OURS = 'https://ailrk.github.io/noodleOS/store/';
  const sha256 = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');

  window.noodleos.registerPlugin({
    name: 'Plugin Store',
    icon: 'bx-store-alt',
    description: T('Browse plugin stores and install plugins from them. Which stores there are is set in the config (plugin_store).'),
    desktop: {
      async run(ui) {
        const { win, body } = open(ui, T('Plugin Store'), 760, 600);
        body.style.padding = '0'; body.style.gap = '0';
        win.show();
        let known;
        try { known = await (await ui.fetch('/plugins/stores')).json(); }
        catch { body.append(h('div', { class: 'tl-muted', style: 'padding:24px;text-align:center' }, T("The list of stores couldn't be read."))); return; }
        // Where none is named in the config, noodleOS's own list of plugins is the store. (Named but none of them an
        // address, as `plugin_store = ["none"]`: there's no store.)
        const stores = known.stores.length ? known.stores.filter(url => /^https?:\/\//i.test(url)) : [OURS];
        if (stores.length === 0) {
          body.append(h('div', { style: 'padding:28px;display:flex;flex-direction:column;gap:10px;align-items:center;text-align:center' },
            h('i', { class: 'bx bx-store-alt', style: 'font-size:40px;color:var(--muted)' }),
            h('strong', {}, T('No plugin store is set up yet.')),
            h('span', { class: 'tl-muted' }, T('Whoever runs this noodleOS names the stores in its config:')),
            h('code', { class: 'tl-card tl-mono' }, 'plugin_store = ["https://plugins.example.org"]')));
          return;
        }
        const frame = h('iframe', { style: 'flex:1;width:100%;border:0;background:var(--background1)', sandbox: 'allow-scripts allow-popups allow-downloads', referrerpolicy: 'no-referrer', title: T('Plugin Store') });
        const pick = h('select', { 'aria-label': T('Store'), style: 'flex:1;min-width:0' }, ...stores.map(url => h('option', { value: url }, new URL(url).host)));
        let store = stores[0];
        // (In the person's language, where the store has it.)
        const go = url => { store = url; const page = new URL(url); page.searchParams.set('lang', window.noodleosI18n?.locale ?? 'en'); frame.src = page.href; };
        pick.onchange = () => go(pick.value);
        const bar = h('div', { class: 'tl-row', style: 'padding:8px 10px;border-bottom:1px solid var(--border)' },
          h('i', { class: 'bx bx-store-alt tl-muted' }), stores.length > 1 ? pick : h('span', { class: 'tl-grow tl-muted' }, new URL(store).host),
          h('a', { class: 'btn btn-icon btn-sm', href: store, target: '_blank', rel: 'noopener noreferrer', title: T('Open the store in a new tab'), 'aria-label': T('Open the store in a new tab') }, h('i', { class: 'bx bx-link-external' })));
        body.append(bar, frame);

        /** Install what the store's page asked for; the answer goes back to it. */
        const install = async (plugin) => {
          const answer = (ok, why) => frame.contentWindow?.postMessage({ type: 'noodleos-plugin-store:installed', id: plugin.id, ok, why }, '*');
          try {
            if (!known.admin) return answer(false, T('Only an admin installs plugins.'));
            // The file is the store's own: not wherever its page says.
            if (typeof plugin?.url !== 'string' || new URL(plugin.url).origin !== new URL(store).origin) return answer(false, T("The store named a file that isn't its own."));
            const name = String(plugin.name ?? '').slice(0, 80).trim();
            if (!name) return answer(false, T('The plugin has no name.'));
            if (!confirm(T('Install "{name}" from {store}?\n\nIt will run in the browser of everyone who uses this noodleOS.', { name, store: new URL(store).host }))) return answer(false, T('Not installed.'));
            const res = await fetch(plugin.url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
            if (!res.ok) return answer(false, T("The store didn't give the file."));
            const source = await res.text();
            if (source.length > MOST) return answer(false, T('too long for a plugin (1 MB at most)'));
            if (plugin.sha256 && await sha256(source) !== plugin.sha256) return answer(false, T("The file isn't the one the store described."));
            const added = await ui.fetch('/plugins/install', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, source }) });
            if (!added.ok) return answer(false, T(await added.text()) || T("It wasn't installed."));
            ui.notify(T('{name} installed', { name }));
            answer(true);
          } catch (e) { answer(false, T("It wasn't installed.")); }
        };
        const heard = e => { if (e.source === frame.contentWindow && e.data?.type === 'noodleos-plugin-store:install') void install(e.data.plugin ?? {}); };
        window.addEventListener('message', heard);
        const closed = win.onClose;
        win.onClose = () => { window.removeEventListener('message', heard); closed?.(); };
        go(store);
      },
    },
  });
})();
