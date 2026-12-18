# Credits

## Deep-sky artwork

The banner artwork in `src/assets/heroes/` comes from the
[NASA Image and Video Library](https://images.nasa.gov). NASA content is
generally not copyrighted and may be used without requesting permission; NASA
asks that the credit line be carried, which is what this file is for.

| File | Subject | Credit | NASA id |
|---|---|---|---|
| `bubble.webp` | The Bubble Nebula, NGC 7635 | NASA, ESA, STScI | `GSFC_20171208_Archive_e000382` |
| `cosmic-cliffs.webp` | The Cosmic Cliffs in the Carina Nebula | NASA, ESA, CSA, STScI | `carina_nebula` |
| `westerlund.webp` | The star cluster Westerlund 2 | NASA, ESA, STScI | `GSFC_20171208_Archive_e000742` |
| `mystic-mountain.webp` | Mystic Mountain, a pillar in the Carina Nebula | NASA, ESA, STScI | `GSFC_20171208_Archive_e002064` |
| `southern-ring.webp` | The Southern Ring Nebula | NASA, ESA, CSA, STScI | `southern_ring_nebula` |
| `horsehead.webp` | The Horsehead Nebula | NASA, ESA, STScI | `GSFC_20171208_Archive_e001518` |

Each file is a 1400x820 WebP re-encode of the NASA original, cropped and
compressed for use as a page background. The originals are available from
`https://images.nasa.gov/details/<NASA id>`.

**If you add one**, take it from images.nasa.gov rather than an ESA-hosted
mirror. ESA releases (esahubble.org, esawebb.org) are CC BY 4.0, which carries a
mandatory attribution obligation rather than the voluntary one above, and would
need a visible in-app credit.

The same table is kept in machine-readable form in `src/lib/heroImagery.ts`.

The Explore page's browse tiles use six of the banners above, plus two more from
the same library in `src/assets/explore/` (960x600 WebP, attention-cropped):

| File | Subject | Credit | NASA id |
|---|---|---|---|
| `sombrero-galaxy.webp` | The Sombrero Galaxy, M104 | NASA/ESA and The Hubble Heritage Team (STScI/AURA) | `PIA15226` |
| `antennae-galaxies.webp` | The Antennae Galaxies | NASA, ESA, and the Hubble Heritage Team (STScI/AURA) | `GSFC_20171208_Archive_e001327` |

Both are kept in machine-readable form in `src/lib/exploreArt.ts`.

## Comet picture

The picture shown for a comet that has none of its own in the library
(`server/data/cometImage.ts`) is Comet NEOWISE photographed from the
International Space Station on 5 July 2020. Credit: NASA. Public domain, from
[Wikimedia Commons](https://commons.wikimedia.org/wiki/File:ISS-63_Comet_Neowise_(1)_(cr1).jpg)
(original: [NASA Johnson on Flickr](https://www.flickr.com/photos/nasa2explore/50087542858/)).
Cropped to 540x360.

## Sky survey imagery

Catalog object images are cut from the Digitized Sky Survey (DSS2), fetched on
demand and cached locally. The DSS was produced at the Space Telescope Science
Institute under U.S. Government grant NAG W-2166.

## Milky Way picture

The picture shown for an object named "Milky Way" until someone picks another one is embedded in
`server/data/milkyWayImage.ts` (see `server/lib/milkyWayCuration.ts`). It is "The Milky Way arch in the
steppes of Kazakhstan" by Astrobond, licensed
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). It was center cropped to 3:2 and re-encoded
as a 1200 x 800 JPEG; no other change was made. The original is on
[Wikimedia Commons](https://commons.wikimedia.org/wiki/File:The_Milky_Way_arch_in_the_steppes_of_Kazakhstan.jpg).
This adapted copy is shared under the same CC BY-SA 4.0 license.

## Sky view

The Sky tab on the Control page opens [Stellarium Web](https://stellarium-web.org),
made by the Stellarium team, in a window over the page. Nebulis serves its own copy
of it from `public/stellarium` (the list of files is `scripts/stellarium-files.json`;
`scripts/mirror-stellarium.mjs` and the other scripts that make it are in this
repository, along with a notice and the license text that sit beside the copy). The copy
changes only the web addresses (they point at the Nebulis server) and removes analytics;
Nebulis adds a small overlay that draws the telescope's field. Deeper survey and star
data is fetched from Stellarium's servers by the Nebulis server as an area is viewed,
then cached. Stellarium Web is offered under AGPL-3.0 or a commercial
license; the notice on the Sky tab names Stellarium and links to it.

The Mac app bundles the same engine (frontend 1.16.0, the same base set as the web copy, about 29 MB, with the same notice and license
text) for its Sky Map page, built by `nebulis-apple/scripts/bundle-stellarium.mjs`. Deeper
data is fetched from Stellarium's servers on demand and cached on that Mac.

The Sky 2 view on the sky map (`/sky`) frames the same copy with Stellarium's own
interface hidden. A small script (`scripts/stellarium-embed.js`) sets the time, the
view and the layers from the sky map's controls and draws the user's objects and the
camera frame over the sky. Because Stellarium's interface, with its name and license,
is hidden there, a line in the bottom-right corner of the map credits Stellarium Web
and links to its source code (AGPL-3.0). The sky survey imagery is the Digitized Sky Survey (STScI/NASA, colored and tiled by
CDS, terms at http://archive.stsci.edu/dss/copyright.html); the star tiles, Milky Way and
Moon textures are Stellarium Labs' (the Moon texture is CC BY 4.0, from images by Oleg
Pluton). All of it is served through the same cache.

## Seestar control channel

The Scope tools panel talks to the Seestar on its own control port (TCP 4700). The
message names, parameter shapes and the sign-in handshake were learned from the
documentation and measurements of the open-source
[seestarpy](https://github.com/astronomyk/seestarpy) project (GPL-3.0). No
seestarpy code is used: the client in `server/lib/seestar/scopeLink.ts` is written
from scratch for Nebulis. No ZWO key or file ships with Nebulis. The connection key
is read, on the user's own server, from the Seestar app file the user supplies.

## Deep-sky catalog data

The deep-sky catalog was built from [OpenNGC](https://github.com/mattiaverga/OpenNGC) by
Mattia Verga and contributors, licensed
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). It has been edited and
extended here. The shorter width of each object (`minorArcmin` in
`server/data/dso-catalog.json`) is OpenNGC's axis ratio applied to the size recorded here.
