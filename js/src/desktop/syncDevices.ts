/*
 * Settings → Sync: the folders kept the same on one's own machines.
 *
 * A device is a folder of a storage, and a token made for it: the program
 * on the machine (sync/, `noodle-sync`) has the token, and with it may do
 * in that folder what its user may do there (NoodleOS.Sync). The token is
 * shown once, when the device is made, with what to type on the machine.
 * Taking a device away ends what its token lets in.
 */

import * as Client from '../lib/client.js';
import { tr } from '../lib/i18n.js';

interface Device { id: string; name: string; target: string; folder: string; made: string }

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  e.append(...children);
  return e;
}

const json = async (res: Response) => res.ok ? res.json() : Promise.reject(new Error(tr(await res.text()) || tr('The server didn\'t answer')));
const send = (method: string, url: string, body?: unknown) => Client.noodleosFetch(url,
  { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(json);

/** The storages there are, as the sidebar has them. */
function storages(): { id: string; name: string }[] {
  return [...document.querySelectorAll<HTMLElement>('.target-tab[data-target-id]')].map(t => ({ id: t.dataset.targetId!, name: t.dataset.targetName ?? '' }));
}

/** A folder as typed ("docs/work") as the server has paths: each name written for an address. */
const asPath = (typed: string) => typed.split('/').filter(Boolean).map(encodeURIComponent).join('/');

export function mount(root: HTMLElement): void {
  const list = el('div', 'sync-devices');
  const said = el('div', 'state-file-report');
  const name = el('input', 'form-control'), folder = el('input', 'form-control');
  const storage = el('select', 'form-control', ...storages().map(s => Object.assign(el('option', '', s.name), { value: s.id })));
  const make = el('button', 'btn btn-accent', el('i', 'bx bx-plus'), ' ' + tr('Make a device'));
  name.placeholder = tr('Its name (laptop)');
  folder.placeholder = tr('Folder (empty: all of it)');
  for (const [input, label] of [[name, tr('Its name (laptop)')], [storage, tr('Storage')], [folder, tr('Folder (empty: all of it)')]] as const) input.setAttribute('aria-label', label);

  const draw = (devices: Device[]) => {
    const named = new Map(storages().map(s => [s.id, s.name]));
    list.replaceChildren(...(devices.length ? devices.map(d => {
      const remove = el('button', 'btn btn-sm', el('i', 'bx bx-x'));
      remove.title = tr('Take it away'); remove.setAttribute('aria-label', remove.title);
      remove.addEventListener('click', () => send('DELETE', `/synced/${encodeURIComponent(d.id)}`).then(s => draw(s.devices)).catch(e => said.replaceChildren(el('p', '', e.message))));
      const where = [named.get(d.target) ?? tr('(removed storage)'), ...decodeURIComponent(d.folder).split('/').filter(Boolean)].join(' › ');
      return el('div', 'sync-device', el('i', 'bx bx-laptop'), el('strong', '', d.name), el('span', '', where), remove);
    }) : [el('p', 'settings-hint', tr('No devices yet.'))]));
  };

  make.addEventListener('click', async () => {
    try {
      const made = await send('POST', '/synced', { name: name.value, target: storage.value, folder: asPath(folder.value) }) as { token: string };
      const line = `noodle-sync init ${location.origin} ${made.token} ~/noodle`;
      said.replaceChildren(
        el('p', '', tr('Made. On that machine, type this once, then `noodle-sync run` in the folder. The token isn\'t shown again:')),
        el('pre', 'sync-device-token', line));
      name.value = '';
      draw((await send('GET', '/synced')).devices);
    } catch (e) { said.replaceChildren(el('p', '', (e as Error).message)); }
  });

  root.replaceChildren(el('div', 'state-file',
    el('section', 'settings-section',
      el('h3', 'settings-section-title', el('i', 'bx bx-sync'), ' ' + tr('Synced folders')),
      el('p', 'settings-hint', tr('A folder kept the same on a machine of yours, by the noodle-sync program there. Each machine is a device, with a token of its own; take a device away and its token lets nothing in.')),
      list,
      el('div', 'state-file-row', name, storage, folder, make),
      said)));
  send('GET', '/synced').then(s => draw(s.devices)).catch(() => draw([]));
}
