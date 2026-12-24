/*
 * The folder the file view shows, for plugins: what `ui.folder()` gives, and
 * what an empty spot's menu entries are run on.
 */
import * as Client from '../../lib/client.js';

/** What a folder is to entries: the kind they ask for to be in a folder's menu (`mime: 'inode/directory'`). */
export const FOLDER = 'inode/directory';

/** Its storage, its path as files' paths are written (empty: the storage's top), its name. Null where no folder is shown (Home). */
export function currentFolder(): { targetId: string; path: string; name: string } | null {
  const here = document.querySelector<HTMLElement>('#path-breadcrumb li.active[data-path]');
  const targetId = Client.getCurrentTargetId();
  if (!here || !targetId) return null;
  return { targetId, path: here.dataset.path === '.' ? '' : here.dataset.path ?? '', name: here.textContent?.trim() ?? '' };
}
