# Images

Tools for pictures. All fourteen are in the **Images** box on Home.

## For one picture

Right-click a picture and choose the tool, or open the tool and cable a picture into it.

| | |
| --- | --- |
| **Crop and rotate** | Drag a frame on the picture, in a shape you choose. Turn it, flip it, straighten it. |
| **Resize and convert** | Another size, and PNG, JPEG or WebP at a quality you set. It says what the copy will weigh. |
| **Adjust** | Exposure, contrast, highlights, shadows, warmth, colour, sharpen, blur, with a histogram. |
| **Photo Filter** | A look: black and white, sepia, warm, cool, vivid, faded, dreamy. |
| **Annotate** | Arrows, boxes and words, and parts blurred out. |
| **Strip metadata** | A copy with no camera, date or place in it. |
| **Pixelate and dither** | Mosaic, two colours, newsprint dots, fewer colours. |
| **Colour-blindness** | The picture as seen with each common kind. |
| **Palette** | Its main colours, with their codes. Click one to copy it. |
| **Compare** | Two pictures with a line you slide between them, or what differs lit up. |

**Save a copy** writes beside the picture, named for what was done: `beach (cropped).png`.
The picture itself is never changed.

These chain. Cable Crop into Adjust into Resize and each works on what the one before it
made; the last one's copy is `beach (cropped) (adjusted) (50%).jpg`, beside `beach.jpg`.

## For many pictures

Open a folder, select some pictures (or none, for all of them), right-click an empty spot
and choose:

| | |
| --- | --- |
| **Images: batch…** | Each fitted to a size and written as one kind of file, with words across its corner if you want, into a folder of their own. |
| **Images: contact sheet** | All of them on one sheet, with their names. |
| **Images: to a PDF** | A page each, in the order of their names. |
| **Images: to a GIF** | A frame each, over and over. |

## Notes

- Everything happens in the browser: pictures are read, worked on and written back. Very
  large pictures are slow, and a browser has a limit to how big a picture it will draw.
- A picture that goes through any of these comes out without its EXIF. That's the point of
  Strip metadata, and a side effect of the rest.
- A GIF has 256 colours a frame, so photographs lose some.
- What each tool does is also there for other plugins, as `window.noodleosImages`.

## Tests

`store/plugins/images.test.mjs` tries the operations on pictures made for it, and the
windows by using them in a browser.
