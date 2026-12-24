#!/bin/sh
# The sample files the site's pictures are taken of (site/shots.mjs): photos and
# films fetched from Wikimedia Commons, documents, and what a NAS might hold.
#
#   site/demo.sh FOLDER
#
# The photos and films are in the public domain (the US National Park Service's,
# but for one), each fetched small from its page on Commons: the name after
# `photo` or `film` below is its file there. Needs curl, ffmpeg for the films,
# and Chromium and Python for the documents.
set -eu
cd "$1"
mkdir -p Photos/Glacier Photos/Arches Photos/Yellowstone Videos Documents/Recipes Documents/Work Documents/Taxes remote/nas/Films remote/nas/Music remote/nas/Backups

fetch() { # url file
  [ -s "$2" ] || { curl -sSfL --retry 5 --retry-delay 5 --retry-all-errors -A "noodleos-site-demo/1.0" -o "$2" "$1"; sleep 1; }
}
# A photo of Commons, 1280 wide.
photo() { # file "Name on Commons.jpg"
  fetch "https://commons.wikimedia.org/wiki/Special:FilePath/$(printf %s "$2" | sed 's/ /_/g; s/(/%28/g; s/)/%29/g; s/,/%2C/g')?width=1280" "$1"
}
# A film of Commons: its first seconds, small.
film() { # file "Name on Commons.webm" seconds
  fetch "https://commons.wikimedia.org/wiki/Special:FilePath/$(printf %s "$2" | sed 's/ /_/g; s/(/%28/g; s/)/%29/g; s/,/%2C/g')" "$1.whole.webm"
  ffmpeg -y -loglevel error -i "$1.whole.webm" -t "$3" -vf scale=854:-2 -an -c:v libx264 -crf 28 -pix_fmt yuv420p -movflags +faststart "$1"
  rm "$1.whole.webm"
}

photo Photos/Glacier/avalanche-lake.jpg    "Avalanche Lake, Glacier National Park.jpg"
photo Photos/Glacier/aurora.jpg            "Aurora Borealis at Glacier National Park (26368504193).jpg"
photo Photos/Glacier/hidden-lake-trail.jpg "Glacier National Park Hike to Hidden Lake 4365.jpg"
photo Photos/Glacier/valley.jpg            "Glacier National Park GLAC3335.jpg"
photo Photos/Glacier/ridge.jpg             "Glacier National Park GLAC3337.jpg"
photo Photos/Glacier/waterton-lakes.jpg    "Waterton Lakes National Park (48490188676).jpg"
photo Photos/Arches/balanced-rock.jpg      "Balanced Rock at sunset (35509229652).jpg"
photo Photos/Arches/delicate-arch.jpg      "Delicate Arch Sunset (8406472644).jpg"
photo Photos/Arches/delicate-arch-clouds.jpg "Cloudy Sunset at Delicate Arch (8520706358).jpg"
photo Photos/Arches/double-o-snow.jpg      "Double O Arch Snowy Sunset (11369901875).jpg"
photo Photos/Arches/salt-valley.jpg        "Salt Valley Sunset (9494888323).jpg"
photo Photos/Arches/la-sal-mountains.jpg   "Sunset at La Sal Mountains Viewpoint (9447149834).jpg"
photo Photos/Yellowstone/black-canyon.jpg  "Smoky sunrise over Black Canyon of the Yellowstone.jpg"
photo Photos/Yellowstone/hayden-valley.jpg "Big landscape, little coyote in Hayden Valley (40261897722).jpg"
photo Photos/Yellowstone/republic-pass.jpg "Looking into Yellowstone from Republic Pass (18432041419).jpg"
photo Photos/Yellowstone/wolves.jpg        "Yellowstone Wolves.jpg"
photo Photos/moraine-lake.jpg              "Moraine Lake 17092005.jpg"
photo Photos/joshua-tree.jpg               "Joshua tree with clouds over Hidden Valley at sunset (50309331966).jpg"
photo Photos/bear-glacier.jpg              "Bear Glacier, Kenai Fjords National Park (6808652535).jpg"

film Videos/ear-spring.mp4     "Ear Spring activity post-eruption (2) (44707092114).webm" 8
film Videos/ear-spring-pan.mp4 "Ear Spring activity post-eruption (pan) (45379913852).webm" 8
cp Videos/ear-spring.mp4 remote/nas/Films/yellowstone-2025.mp4
cp Photos/Yellowstone/wolves.jpg remote/nas/poster.jpg

# Documents of the kinds noodleOS opens itself: Markdown, a table, JSON, a
# PDF (printed by Chromium from a page written here), a Word document and a zip.
cat > Documents/Recipes/shoyu-ramen.md <<'DOC'
# Shoyu ramen

For two. About forty minutes.

## Broth
- 1 l chicken stock
- 2 tbsp soy sauce
- 1 piece kombu
- 1 thumb of ginger, sliced

## Toppings
- soft eggs, scallions, naruto
- a sheet of nori each

Simmer the stock with the kombu and ginger for 20 minutes. Take them out,
season with the soy sauce, and pour over the noodles.
DOC
printf 'Miso, butter, corn.\n' > Documents/Recipes/miso-ramen.md
cat > Documents/trip-budget.csv <<'DOC'
Item,Category,Days,Per day,Total
Flights,Travel,1,640,640
Rental car,Travel,9,58,522
Fuel,Travel,9,22,198
Park passes,Parks,1,80,80
Campsites,Lodging,6,32,192
Motel,Lodging,3,110,330
Groceries,Food,9,35,315
Diners,Food,9,28,252
Bear spray,Gear,1,45,45
Gas canisters,Gear,1,18,18
DOC
cat > Documents/gear.json <<'DOC'
{
  "trip": "Glacier, Yellowstone, Arches",
  "nights": { "tent": 6, "motel": 3 },
  "packed": true,
  "gear": [
    { "item": "tent", "weight_kg": 2.1 },
    { "item": "stove", "weight_kg": 0.4 },
    { "item": "bear spray", "weight_kg": 0.3 }
  ]
}
DOC
cat > itinerary.html <<'DOC'
<!doctype html><meta charset="utf-8"><title>Itinerary</title>
<style>body{font:15px/1.55 Georgia,serif;margin:48px 56px;color:#222}h1{font-size:30px;margin:0 0 4px}h2{font-size:18px;margin:26px 0 6px;border-bottom:1px solid #bbb}
p.sub{color:#666;margin:0 0 20px}table{border-collapse:collapse;width:100%}td{padding:5px 8px;border-bottom:1px solid #ddd}td:first-child{width:90px;color:#666}</style>
<h1>Three parks in nine days</h1><p class="sub">Glacier, Yellowstone, Arches · September</p>
<h2>Glacier</h2><table><tr><td>Day 1</td><td>Fly in, drive to Apgar, camp by Lake McDonald</td></tr><tr><td>Day 2</td><td>Avalanche Lake trail, 9 km return</td></tr><tr><td>Day 3</td><td>Going-to-the-Sun Road, Hidden Lake overlook</td></tr></table>
<h2>Yellowstone</h2><table><tr><td>Day 4</td><td>Drive south, Mammoth Hot Springs</td></tr><tr><td>Day 5</td><td>Hayden Valley at dawn, Grand Canyon of the Yellowstone</td></tr><tr><td>Day 6</td><td>Upper Geyser Basin, Ear Spring, Old Faithful</td></tr></table>
<h2>Arches</h2><table><tr><td>Day 7</td><td>Long drive to Moab, motel</td></tr><tr><td>Day 8</td><td>Delicate Arch at sunset, 5 km return</td></tr><tr><td>Day 9</td><td>Balanced Rock, Double O Arch, drive out</td></tr></table>
DOC
for chromium in "${NOODLEOS_CHROMIUM:-}" chromium chromium-browser google-chrome; do
  [ -n "$chromium" ] && command -v "$chromium" > /dev/null && break
done
"$chromium" --headless --no-sandbox --disable-gpu --no-pdf-header-footer --print-to-pdf=Documents/itinerary.pdf "file://$PWD/itinerary.html" > /dev/null 2>&1
rm itinerary.html
python3 - <<'DOC'
import zipfile
# A Word document, as small as one can be: its text, and the two files that say what's what.
paragraphs = [("Packing list", True), ("Sleeping", True), ("Tent, two sleeping bags, two mats, one pillow we will fight over.", False),
              ("Cooking", True), ("Stove, two gas canisters, pot, two bowls, chopsticks, instant ramen for emergencies.", False),
              ("Walking", True), ("Boots, rain shells, water for a day each, bear spray, the paper map.", False)]
bold_look = '<w:rPr><w:b/><w:sz w:val="32"/></w:rPr>'
body = "".join(f'<w:p><w:r>{bold_look if bold else ""}<w:t>{text}</w:t></w:r></w:p>' for text, bold in paragraphs)
with zipfile.ZipFile("Documents/packing-list.docx", "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    z.writestr("_rels/.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    z.writestr("word/document.xml", f'<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}</w:body></w:document>')
with zipfile.ZipFile("Documents/arches-photos.zip", "w", zipfile.ZIP_DEFLATED) as z:
    for name in ["delicate-arch.jpg", "balanced-rock.jpg", "salt-valley.jpg", "double-o-snow.jpg"]:
        z.write("Photos/Arches/" + name, "arches/" + name)
    z.writestr("arches/notes.txt", "Best light at Delicate Arch: the last hour before sunset.\n")
DOC
printf 'Q3 plan\n\n1. Ship the sync client\n2. More storage plugins\n' > Documents/Work/plan.txt
echo "notes for the trip" > Documents/todo.txt
# (Only their names and sizes show: what's in them doesn't matter.)
filler() { head -c "$2" /dev/zero > "$1"; }
filler Documents/budget.xlsx 38211
filler Documents/talk-slides.pptx 2203118
filler Documents/voice-memo.mp3 1920331
filler Documents/Taxes/2025.pdf 220113
filler remote/nas/Films/wedding.mkv 91203310
filler remote/nas/Music/mixtape.flac 31203310
filler remote/nas/Music/demo.mp3 4203310
filler remote/nas/Backups/laptop.tar.zst 71203310
filler remote/nas/readme.txt 312
