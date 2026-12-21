/*
 * The player for video and audio (viewer.ts shows it): the browser's own
 * <video> and <audio>, with controls of ours over them, the same in every
 * browser.
 *
 *   - a seek bar that shows what's loaded, says the time under the pointer,
 *     and is dragged to scrub
 *   - volume and speed, kept for next time (this browser's)
 *   - where a long file was left, so it goes on from there
 *   - loop, picture in picture, full screen
 *   - subtitles: a .vtt or .srt of the same name beside the video is shown
 *   - for audio, the sound itself drawn while it plays
 *   - keys: space/K play, ← → 5 s (J L 10 s), ↑ ↓ volume, M mute, F full
 *     screen, C subtitles, < > speed, 0–9 to that tenth, Home/End
 *
 * Nothing here knows of files or folders: it's given an address to play.
 */
import { tr } from '../lib/i18n.js';
import { clock, srtToVtt } from './mediaTime.js';
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const PREFS = 'noodleos-player';
const PLACES = 'noodleos-player-places';
/** How many files' places are remembered. */
const MOST_PLACES = 200;
function readJson(key, fallback) {
    try {
        return { ...fallback, ...JSON.parse(localStorage.getItem(key) ?? '{}') };
    }
    catch {
        return fallback;
    }
}
function writeJson(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    }
    catch { /* private mode: until the page goes */ }
}
function el(tag, className, html = '') {
    const e = document.createElement(tag);
    e.className = className;
    e.innerHTML = html;
    return e;
}
function button(className, icon, label) {
    const b = el('button', `mp-btn ${className}`, `<i class="bx ${icon}"></i>`);
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    return b;
}
export function createPlayer(opts) {
    const prefs = readJson(PREFS, { volume: 1, muted: false, speed: 1, loop: false, captions: true });
    const savePrefs = () => writeJson(PREFS, prefs);
    const root = el('div', `mp mp-${opts.kind}`);
    root.tabIndex = -1;
    const media = document.createElement(opts.kind);
    media.className = 'mp-media';
    media.preload = 'metadata';
    media.src = opts.url;
    media.volume = prefs.volume;
    media.muted = prefs.muted;
    media.loop = prefs.loop;
    const video = media instanceof HTMLVideoElement ? media : null;
    if (video)
        video.playsInline = true;
    // What's over the picture: the sound drawn (audio), a mark when play or
    // pause is pressed, a spinner while it waits, and what went wrong.
    const stage = el('div', 'mp-stage');
    const bars = el('canvas', 'mp-bars');
    const flash = el('div', 'mp-flash', '<i class="bx bx-play"></i>');
    const waiting = el('div', 'mp-waiting');
    const failed = el('div', 'mp-failed');
    failed.hidden = true;
    stage.append(media, ...(video ? [] : [bars, el('div', 'mp-title')]), flash, waiting, failed);
    if (!video)
        stage.querySelector('.mp-title').textContent = opts.title;
    // The controls.
    const seek = el('div', 'mp-seek', '<div class="mp-loaded"></div><div class="mp-played"></div><div class="mp-knob"></div><div class="mp-at"></div>');
    seek.tabIndex = 0;
    seek.setAttribute('role', 'slider');
    seek.setAttribute('aria-label', tr('Seek'));
    const [loaded, played, knob, at] = [...seek.children];
    const play = button('mp-play', 'bx-play', tr('Play (Space)'));
    const time = el('button', 'mp-time');
    time.type = 'button';
    time.title = tr('Time played; click for time left');
    const mute = button('mp-mute', 'bx-volume-full', tr('Mute (M)'));
    const volume = el('input', 'mp-volume');
    volume.type = 'range';
    volume.min = '0';
    volume.max = '1';
    volume.step = '0.02';
    volume.setAttribute('aria-label', tr('Volume'));
    const speed = el('button', 'mp-btn mp-speed');
    speed.type = 'button';
    speed.title = tr('Speed (< and >)');
    const loop = button('mp-loop', 'bx-repeat', tr('Play again when it ends'));
    const captions = button('mp-cc', 'bx-captions', tr('Subtitles (C)'));
    captions.hidden = true;
    const pip = button('mp-pip', 'bx-dock-bottom', tr('Picture in picture'));
    pip.hidden = !video || !document.pictureInPictureEnabled;
    const full = button('mp-full', 'bx-fullscreen', tr('Full screen (F)'));
    full.hidden = !video;
    const spacer = el('span', 'mp-grow');
    const row = el('div', 'mp-row');
    row.append(play, time, spacer, captions, loop, speed, mute, volume, pip, full);
    const controls = el('div', 'mp-controls');
    controls.append(seek, row);
    root.append(stage, controls);
    let showLeft = false, scrubbing = false, destroyed = false, idle = 0, track = null;
    const duration = () => Number.isFinite(media.duration) ? media.duration : 0;
    // ---- drawing what's so -------------------------------------------------
    const drawTime = () => {
        const d = duration(), t = media.currentTime;
        time.textContent = showLeft && d ? `−${clock(d - t)} / ${clock(d)}` : `${clock(t)} / ${clock(d)}`;
        const part = d ? Math.min(1, t / d) : 0;
        played.style.width = `${part * 100}%`;
        knob.style.left = `${part * 100}%`;
        seek.setAttribute('aria-valuenow', String(Math.round(part * 100)));
        seek.setAttribute('aria-valuetext', clock(t));
    };
    const drawLoaded = () => {
        const d = duration();
        let end = 0;
        for (let i = 0; i < media.buffered.length; i++)
            if (media.buffered.start(i) <= media.currentTime + 0.5)
                end = Math.max(end, media.buffered.end(i));
        loaded.style.width = d ? `${Math.min(1, end / d) * 100}%` : '0';
    };
    const drawPlay = () => {
        const paused = media.paused || media.ended;
        play.innerHTML = `<i class="bx ${media.ended ? 'bx-revision' : paused ? 'bx-play' : 'bx-pause'}"></i>`;
        play.title = paused ? tr('Play (Space)') : tr('Pause (Space)');
        play.setAttribute('aria-label', play.title);
        root.classList.toggle('is-paused', paused);
    };
    const drawSound = () => {
        const quiet = media.muted || media.volume === 0;
        mute.innerHTML = `<i class="bx ${quiet ? 'bx-volume-mute' : media.volume < 0.5 ? 'bx-volume-low' : 'bx-volume-full'}"></i>`;
        volume.value = String(media.muted ? 0 : media.volume);
        volume.style.setProperty('--part', `${(media.muted ? 0 : media.volume) * 100}%`);
    };
    const drawSpeed = () => { speed.textContent = `${media.playbackRate}×`; speed.classList.toggle('is-on', media.playbackRate !== 1); };
    const drawLoop = () => { loop.classList.toggle('is-on', media.loop); loop.setAttribute('aria-pressed', String(media.loop)); };
    const drawCaptions = () => {
        if (track)
            track.track.mode = prefs.captions ? 'showing' : 'hidden';
        captions.classList.toggle('is-on', prefs.captions);
        captions.setAttribute('aria-pressed', String(prefs.captions));
    };
    /** Say what a key did, in the middle, for a moment. */
    const say = (html) => {
        flash.innerHTML = html;
        flash.classList.remove('is-shown');
        void flash.offsetWidth;
        flash.classList.add('is-shown');
    };
    // ---- doing things ------------------------------------------------------
    const toggle = () => {
        if (media.paused || media.ended) {
            void media.play().catch(() => { });
            say('<i class="bx bx-play"></i>');
        }
        else {
            media.pause();
            say('<i class="bx bx-pause"></i>');
        }
    };
    const jump = (by) => { media.currentTime = Math.max(0, Math.min(duration() || Infinity, media.currentTime + by)); say(`<span>${by > 0 ? '+' : '−'}${Math.abs(by)}s</span>`); wake(); };
    const setVolume = (v) => { media.volume = Math.max(0, Math.min(1, v)); media.muted = media.volume === 0; prefs.volume = media.volume; prefs.muted = media.muted; savePrefs(); };
    const setSpeed = (s) => { media.playbackRate = s; prefs.speed = s; savePrefs(); say(`<span>${s}×</span>`); };
    const stepSpeed = (by) => { const i = SPEEDS.indexOf(media.playbackRate); setSpeed(SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, (i < 0 ? SPEEDS.indexOf(1) : i) + by))]); };
    const toggleMute = () => { media.muted = !media.muted; if (!media.muted && media.volume === 0)
        media.volume = 0.5; prefs.muted = media.muted; prefs.volume = media.volume; savePrefs(); };
    const toggleFull = () => { if (document.fullscreenElement)
        void document.exitFullscreen();
    else
        void root.requestFullscreen?.().catch(() => { }); };
    const toggleCaptions = () => { if (!track)
        return; prefs.captions = !prefs.captions; savePrefs(); drawCaptions(); say(`<span>${prefs.captions ? tr('Subtitles on') : tr('Subtitles off')}</span>`); };
    // The controls go when a video plays and nothing moves; anything brings them back.
    const wake = () => {
        root.classList.remove('is-idle');
        clearTimeout(idle);
        if (video && !media.paused)
            idle = window.setTimeout(() => { if (!scrubbing && !controls.matches(':hover'))
                root.classList.add('is-idle'); }, 2500);
    };
    // ---- the seek bar ------------------------------------------------------
    const partAt = (e) => { const r = seek.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
    seek.addEventListener('pointermove', e => {
        const part = partAt(e);
        at.textContent = clock(part * duration());
        at.style.left = `${part * 100}%`;
        if (scrubbing) {
            media.currentTime = part * duration();
            drawTime();
        }
    });
    seek.addEventListener('pointerdown', e => {
        if (!duration())
            return;
        scrubbing = true;
        seek.setPointerCapture(e.pointerId);
        seek.classList.add('is-scrubbing');
        media.currentTime = partAt(e) * duration();
        drawTime();
    });
    const endScrub = () => { scrubbing = false; seek.classList.remove('is-scrubbing'); wake(); };
    seek.addEventListener('pointerup', endScrub);
    seek.addEventListener('pointercancel', endScrub);
    // ---- buttons -----------------------------------------------------------
    play.addEventListener('click', toggle);
    stage.addEventListener('click', e => { if (e.target === media || e.target === bars || e.target === stage)
        toggle(); });
    stage.addEventListener('dblclick', () => { if (video)
        toggleFull(); });
    time.addEventListener('click', () => { showLeft = !showLeft; drawTime(); });
    mute.addEventListener('click', toggleMute);
    volume.addEventListener('input', () => setVolume(Number(volume.value)));
    speed.addEventListener('click', () => { const i = SPEEDS.indexOf(media.playbackRate); setSpeed(SPEEDS[(i + 1) % SPEEDS.length]); });
    loop.addEventListener('click', () => { media.loop = !media.loop; prefs.loop = media.loop; savePrefs(); drawLoop(); });
    captions.addEventListener('click', toggleCaptions);
    full.addEventListener('click', toggleFull);
    pip.addEventListener('click', () => {
        if (!video)
            return;
        if (document.pictureInPictureElement)
            void document.exitPictureInPicture();
        else
            void video.requestPictureInPicture().catch(() => { });
    });
    root.addEventListener('pointermove', wake);
    root.addEventListener('pointerleave', () => { if (video && !media.paused && !scrubbing)
        root.classList.add('is-idle'); });
    const onFull = () => { full.innerHTML = `<i class="bx ${document.fullscreenElement === root ? 'bx-exit-fullscreen' : 'bx-fullscreen'}"></i>`; };
    document.addEventListener('fullscreenchange', onFull);
    // ---- what the media says ----------------------------------------------
    // Where it was left: a long file goes on from there (not from its very end).
    const places = readJson(PLACES, {});
    const keepPlace = () => {
        const d = duration();
        if (d < 120)
            return;
        if (media.currentTime > 10 && media.currentTime < d - 15)
            places[opts.key] = Math.floor(media.currentTime);
        else
            delete places[opts.key];
        const keys = Object.keys(places);
        for (const old of keys.slice(0, Math.max(0, keys.length - MOST_PLACES)))
            delete places[old];
        writeJson(PLACES, places);
    };
    let lastKept = 0;
    media.addEventListener('loadedmetadata', () => {
        const left = places[opts.key];
        if (left && left < duration() - 15) {
            media.currentTime = left;
            say(`<span>${tr('From {time}', { time: clock(left) })}</span>`);
        }
        media.playbackRate = prefs.speed;
        drawTime();
        drawSpeed();
    });
    media.addEventListener('timeupdate', () => {
        if (!scrubbing)
            drawTime();
        drawLoaded();
        if (Math.abs(media.currentTime - lastKept) > 5) {
            lastKept = media.currentTime;
            keepPlace();
        }
    });
    media.addEventListener('progress', drawLoaded);
    media.addEventListener('durationchange', drawTime);
    for (const kind of ['play', 'pause', 'ended'])
        media.addEventListener(kind, () => { drawPlay(); wake(); if (kind !== 'play')
            keepPlace(); });
    media.addEventListener('ended', () => { if (!media.loop)
        opts.onEnded?.(); });
    media.addEventListener('volumechange', drawSound);
    media.addEventListener('ratechange', drawSpeed);
    media.addEventListener('waiting', () => root.classList.add('is-waiting'));
    for (const kind of ['playing', 'canplay', 'seeked'])
        media.addEventListener(kind, () => root.classList.remove('is-waiting'));
    media.addEventListener('error', () => {
        root.classList.remove('is-waiting');
        failed.hidden = false;
        failed.replaceChildren(Object.assign(document.createElement('i'), { className: 'bx bx-error-circle' }), Object.assign(document.createElement('span'), { textContent: tr("This browser can't play this file.") }), Object.assign(document.createElement('a'), { className: 'btn btn-sm', href: opts.url, download: opts.title, textContent: tr('Download') }));
    });
    // ---- subtitles: a .vtt or .srt of the same name, beside the video -----
    if (video)
        void (async () => {
            const beside = (ending) => opts.url.replace(/(file=[^&]*?)(%2E|\.)[A-Za-z0-9]+(&|$)/i, `$1.${ending}$3`);
            for (const ending of ['vtt', 'srt']) {
                const address = beside(ending);
                if (address === opts.url)
                    return;
                const res = await fetch(address).catch(() => null);
                if (!res?.ok || destroyed)
                    continue;
                const text = await res.text();
                const vtt = ending === 'srt' ? srtToVtt(text) : text;
                if (!vtt.trimStart().startsWith('WEBVTT'))
                    continue;
                track = document.createElement('track');
                track.kind = 'subtitles';
                track.label = tr('Subtitles');
                track.src = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
                video.append(track);
                captions.hidden = false;
                drawCaptions();
                return;
            }
        })();
    // ---- audio: the sound, drawn ------------------------------------------
    let audio = null, analyser = null, frame = 0;
    const drawBars = () => {
        if (destroyed || !analyser)
            return;
        frame = requestAnimationFrame(drawBars);
        const ratio = window.devicePixelRatio || 1, w = bars.clientWidth, h = bars.clientHeight;
        if (w < 40 || h < 8)
            return; // not on screen (the window is closing, or minimised)
        if (bars.width !== Math.round(w * ratio)) {
            bars.width = Math.round(w * ratio);
            bars.height = Math.round(h * ratio);
        }
        const ctx = bars.getContext('2d'), data = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(data);
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.clearRect(0, 0, w, h);
        const count = Math.max(16, Math.min(64, Math.floor(w / 9))), gap = 3, each = (w - gap * (count - 1)) / count;
        ctx.fillStyle = getComputedStyle(root).getPropertyValue('--mp-accent') || '#e07a4f';
        for (let i = 0; i < count; i++) {
            // The low end has most of the music: spread it out.
            const from = Math.floor((i / count) ** 2 * data.length * 0.7), to = Math.max(from + 1, Math.floor(((i + 1) / count) ** 2 * data.length * 0.7));
            let peak = 0;
            for (let j = from; j < to; j++)
                peak = Math.max(peak, data[j]);
            const tall = Math.max(3, (peak / 255) * h * 0.9);
            ctx.globalAlpha = 0.35 + 0.65 * (peak / 255);
            ctx.beginPath();
            ctx.roundRect(i * (each + gap), (h - tall) / 2, each, tall, Math.min(each / 2, 4));
            ctx.fill();
        }
    };
    if (!video)
        media.addEventListener('play', () => {
            // (Made on the first play: a browser lets sound be read once the person has asked for it.)
            try {
                if (!audio) {
                    audio = new AudioContext();
                    analyser = audio.createAnalyser();
                    analyser.fftSize = 512;
                    audio.createMediaElementSource(media).connect(analyser).connect(audio.destination);
                }
                void audio.resume();
                cancelAnimationFrame(frame);
                drawBars();
            }
            catch { /* no picture of the sound: it plays all the same */ }
        });
    // ---- keys --------------------------------------------------------------
    const handleKey = (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey)
            return false;
        const at2 = e.target;
        if (at2 === volume && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))
            return true; // the slider's own
        switch (e.key) {
            case ' ':
            case 'k':
            case 'K':
                toggle();
                break;
            case 'ArrowLeft':
                if (e.shiftKey)
                    return false;
                jump(-5);
                break;
            case 'ArrowRight':
                if (e.shiftKey)
                    return false;
                jump(5);
                break;
            case 'j':
            case 'J':
                jump(-10);
                break;
            case 'l':
            case 'L':
                jump(10);
                break;
            case 'ArrowUp':
                setVolume(media.volume + 0.1);
                say(`<span>${Math.round(media.volume * 100)}%</span>`);
                break;
            case 'ArrowDown':
                setVolume(media.volume - 0.1);
                say(`<span>${Math.round(media.volume * 100)}%</span>`);
                break;
            case 'm':
            case 'M':
                toggleMute();
                break;
            case 'f':
            case 'F':
                if (!video)
                    return false;
                toggleFull();
                break;
            case 'c':
            case 'C':
                toggleCaptions();
                break;
            case '<':
            case ',':
                stepSpeed(-1);
                break;
            case '>':
            case '.':
                stepSpeed(1);
                break;
            case 'Home':
                media.currentTime = 0;
                break;
            case 'End':
                media.currentTime = Math.max(0, duration() - 1);
                break;
            default:
                if (/^[0-9]$/.test(e.key) && duration()) {
                    media.currentTime = duration() * Number(e.key) / 10;
                    break;
                }
                return false;
        }
        e.preventDefault();
        wake();
        return true;
    };
    drawTime();
    drawPlay();
    drawSound();
    drawSpeed();
    drawLoop();
    if (opts.autoplay)
        void media.play().catch(() => drawPlay());
    return {
        el: root,
        handleKey,
        destroy() {
            destroyed = true;
            keepPlace();
            clearTimeout(idle);
            cancelAnimationFrame(frame);
            document.removeEventListener('fullscreenchange', onFull);
            media.pause();
            // Taken out, not only revoked: the document keeps a subtitle track it
            // knows of (for its styles), and the track keeps the video and all this.
            if (track) {
                URL.revokeObjectURL(track.src);
                track.remove();
            }
            media.removeAttribute('src');
            media.load(); // lets go of the connection
            void audio?.close();
        },
    };
}
