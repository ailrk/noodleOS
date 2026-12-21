/*
 * What the media player (mediaPlayer.ts) works out that has nothing to do
 * with the page: how a time is written, and subtitles from one form to another.
 */

/** 75 → "1:15"; 3700 → "1:01:40". */
export function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const s = Math.floor(seconds), two = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

/** Subtitles in SubRip's form (.srt) as WebVTT, which is what browsers show. */
export function srtToVtt(srt: string): string {
  return 'WEBVTT\n\n' + srt.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2').trim() + '\n';
}
