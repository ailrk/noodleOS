/*
 * Tests for what the media player works out apart from the page (mediaTime.ts): how a time is written, and subtitles turned from .srt into what
 * browsers show.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clock, srtToVtt } from '../src/ui/mediaTime.ts';

test('a time is minutes and seconds, with hours when there are any', () => {
  assert.equal(clock(0), '0:00');
  assert.equal(clock(75), '1:15');
  assert.equal(clock(59.9), '0:59');
  assert.equal(clock(3700), '1:01:40');
  assert.equal(clock(NaN), '0:00');
  assert.equal(clock(-3), '0:00');
});

test('SubRip subtitles become WebVTT: a header, and dots where the commas were in times', () => {
  const srt = '﻿1\r\n00:00:01,000 --> 00:00:02,500\r\nHello, there\r\n\r\n2\r\n00:01:00,250 --> 00:01:03,000\r\nTwo lines\r\nof it\r\n';
  assert.equal(srtToVtt(srt),
    'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nHello, there\n\n2\n00:01:00.250 --> 00:01:03.000\nTwo lines\nof it\n');
});
