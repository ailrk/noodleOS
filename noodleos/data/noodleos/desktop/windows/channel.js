/*
 * Channels: things said between the people in a workspace document, as
 * they're said. Nothing is kept: who isn't there doesn't hear it, and a
 * reload forgets it. (What should last goes in a window's state.)
 *
 *   const chat = ui.channel('chat');
 *   chat.on((body, from) => …);                 // from: who said it, as presence has them
 *   chat.send({ text: 'hi' });                  // to everyone in the document
 *   chat.send({ text: 'psst' }, { to: [user] }) // only to them (and back to me): a whisper
 *
 * The server passes it on (NoodleOS.Server.Presence.say), a whisper only to
 * those it's for. What's said comes back to whoever said it too, on all
 * their tabs, like to everyone else.
 */
import * as Client from '../../lib/client.js';
import * as Presence from './presence.js';
const listeners = new Map();
/** Something said, from the server (the Said event, see main.ts). */
export function fromServer(said) {
    for (const cb of listeners.get(said.channel) ?? [])
        cb(said);
}
export function channel(name) {
    return {
        send(body, opts = {}) {
            void Client.noodleosFetch('/workspace/say', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tab: Presence.tab(), channel: name, body, ...(opts.to ? { to: opts.to } : {}) }),
            }).catch(() => { });
        },
        on(cb) {
            const heard = (said) => cb(said.body, said.from, said.to !== null && said.to !== undefined);
            if (!listeners.has(name))
                listeners.set(name, new Set());
            listeners.get(name).add(heard);
            return () => { listeners.get(name)?.delete(heard); };
        },
    };
}
