# Plugins

JavaScript plugins that don't come inside noodleOS: add the ones you want.

The Plugin Store tool on Home lists them all, from <https://ailrk.github.io/noodleOS/store/>, and installs one with a click. You can also open Settings → Plugins and drop a plugin's `.js` file there.

To serve this folder as a store of your own:

```sh
noodleos-plugin-store --dir plugins/js --port 5080 --name "noodleOS plugins"
```

```toml
plugin_store = ["http://localhost:5080"]
```

## For files

| | |
| --- | --- |
| [Rename many](batch-rename/) | Rename the selected files, or all in a folder, by one rule. |
| [Checksum](checksum/) | A file's SHA-256, SHA-1 and SHA-512, and whether one you paste matches. |
| [Code viewer](code-viewer/) | Source files open with numbered lines and colour. |
| [Find duplicates](duplicates/) | Files under a folder that are the same, byte for byte. |
| [Folder sizes](folder-sizes/) | What takes the room in a folder, largest first. |
| [Hex viewer](hex-viewer/) | Any file as its bytes, in hex and as text. |
| [Inbox](inbox/) | Paste or drop things into a folder as files. |
| [Music](music/) | A folder's sound files as a playlist. |
| [Photo info](photo-info/) | A photo's camera, exposure, date and place, from its EXIF. |
| [QR for a share link](qr-share/) | A file's share link as a QR code, for a phone. |
| [Zip](zip/) | Unzip an archive beside itself, and zip a folder or the selected files. |
| [Compare and mirror](compare-folders/) | What differs between two folders, on one storage or two, and copy across. |
| [Sort photos by date](sort-by-date/) | Puts a folder's pictures into year and month folders. |
| [Find in files](find-in-files/) | Searches the text inside a folder's files. |
| [Encrypt](encrypt/) | Locks a file with a passphrase, in the browser. |
| [Large and old files](big-old-files/) | Everything under a folder, largest or longest untouched first, to clear out. |
| [Stars](stars/) | Mark files to find again, with tags of your own. |
| [Record](record/) | Screen recorder, voice memo, camera snapshot, a frame from a video, a part of a sound. |

## For rooms

| | |
| --- | --- |
| [Checklist](checklist/) | A to-do list a room shares. |
| [Pins](pins/) | Pin remarks to places on a picture, together. |
| [Poll](poll/) | Put a question to the room: one vote each. |
| [Room timer](room-timer/) | A countdown the whole room sees. |
| [Watch together](watch-together/) | One video for the whole room: play, pause and seek are everyone's. |
| [Slides](slides/) | A Markdown file as a deck, with the room on the same slide. |
| [Shared document](shared-document/) | A text several people write at once, with its Markdown beside it. |
| [Board](board/) | Cards in columns, moved by everyone in the room. |
| [Queue](queue/) | Raise a hand, see who's next, pick someone at random. |

## For cables

| | |
| --- | --- |
| [File picker](file-picker/) | Lists a folder and sends the file you click down a cable. |
| [Inspector](inspector/) | Shows what arrives on a cable. |
| [Save](save/) | Writes what arrives on its cable to a file. |

## For data

| | |
| --- | --- |
| [Chart](chart/) | A CSV, a table or JSON as lines, bars or a pie. |
| [JSON tools](json-tools/) | Query JSON by a path, compare two, convert to and from CSV. |
| [Notebook](notebook/) | Cells of JavaScript with their output, and Markdown between, saved as a file. |
| [Log viewer](log-viewer/) | Follows a log file as it grows, with errors coloured and a filter. |
| [Contacts](contacts/) | Opens contact files (.vcf). |

## For the desktop

| | |
| --- | --- |
| [Desk clock](desk-clock/) | The time and date on Home, large, in a corner. |

## Images

| | |
| --- | --- |
| [Images](images/) | Fourteen tools for pictures: crop, resize, adjust, annotate, strip metadata, palette, compare, and batch, contact sheet, PDF and GIF for many at once. |

## Signals

| | |
| --- | --- |
| [Signals](signals/) | Sound and pictures as signals on cables: 28 windows, from a tone generator and an oscilloscope to a modem and slow-scan pictures. |

## Games

| | |
| --- | --- |
| [Chess](chess/) | Chess for two, at a board everyone in the room sees. |
| [Runner](runner/) | An endless runner for several players, each on their own device. |
| [Board games](board-games/) | Four in a row, Checkers, Go, Sea battle, Sudoku, Mines and Solitaire. |

## Tests

`just test_plugins` uses each plugin through the page in a headless browser (the `*.test.mjs` files here) and checks what ends up on disk or on the other device.
