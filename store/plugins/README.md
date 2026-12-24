# Plugins

JavaScript plugins that don't come inside noodleOS: add the ones you want.

To add one, open Settings → Plugins and drop its `.js` file there. Or serve this folder as a store and install from the Plugin Store tool:

```sh
noodleos-store --dir store/plugins --port 5080 --name "noodleOS plugins"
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

## For rooms

| | |
| --- | --- |
| [Checklist](checklist/) | A to-do list a room shares. |
| [Pins](pins/) | Pin remarks to places on a picture, together. |
| [Poll](poll/) | Put a question to the room: one vote each. |
| [Room timer](room-timer/) | A countdown the whole room sees. |

## For cables

| | |
| --- | --- |
| [File picker](file-picker/) | Lists a folder and sends the file you click down a cable. |
| [Inspector](inspector/) | Shows what arrives on a cable. |
| [Save](save/) | Writes what arrives on its cable to a file. |

## Games

| | |
| --- | --- |
| [Chess](chess/) | Chess for two, at a board everyone in the room sees. |
| [Runner](runner/) | An endless runner for several players, each on their own device. |

## Tests

`just test_plugins` uses each plugin through the page in a headless browser (the `*.test.mjs` files here) and checks what ends up on disk or on the other device.
