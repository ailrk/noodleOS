# Signals

Sound and pictures as signals on cables. A sound goes sample by sample, a picture line by
line, and every window between where it starts and where it ends can change it or show it.
All 28 windows are in the **Signals** box on Home.

## The windows

| | |
| --- | --- |
| **Where a signal starts** | Signal source (sound and picture files), Tone generator, Microphone, Camera, Test card |
| **Looking at it** | Oscilloscope (wave, frequencies, or as a picture), Spectrogram, Level meter, XY scope, Tuner |
| **Changing it** | Signal filters, Equaliser, Delay, Interference |
| **Several at once** | Mixer, Modulator, Channel splitter, Channel joiner |
| **Where it ends** | Speaker, Recorder (a WAV, or a picture as a PNG) |
| **Said as sound** | Touch-tone pad and reader, Morse keyer and reader, Modem sender and receiver, Slow-scan sender and receiver |

## Things to try

- **Tone generator → Oscilloscope.** Change the shape and watch the wave. Add a Speaker to hear it.
- **A photo → Signal source → Signal filters → Oscilloscope** (set to "as a picture"). The
  filters now work on the photo: low-pass blurs it, echo ghosts it, crush posterises it.
- **Test card → Interference → Oscilloscope.** Snow, hum and a rolling picture.
- **Modem sender → Signal filters → Modem receiver.** Add noise until the text breaks.
- **Slow-scan sender → Speaker** on one machine, **Microphone → Slow-scan receiver** on
  another: a picture sent across the room as sound, in about ten seconds.
- **Microphone → Tuner**, and sing.
- **Anything → Recorder**, with a folder open in the file view: it's saved there.

## Notes

- Where a window takes several signals (Mixer, Modulator, Channel joiner), the first one
  sets the pace and the kind of what comes out.
- The Microphone and Camera ask the browser for permission when you press their button, and
  need noodleOS to be open over `https` or at `localhost`.
- Slow-scan here is in the manner of amateur radio's slow-scan TV, not one of its standard
  modes: 64 × 48 pixels, its own timing.
- The Morse reader finds the speed from the dots and dashes it hears, so a first letter
  made only of dashes can be misread until it has heard both.

## Tests

`store/plugins/signals.codes.test.mjs` sends each code through its reader (whole, in
pieces, quieter, with noise, at other sample rates). `signals.test.mjs` cables the windows
together in a browser.
