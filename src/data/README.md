# Bundled sky data

`skyChartData.ts` holds the stars, constellation figures and constellation name positions drawn by the
planner's finder chart (`src/components/planner/SkyChart.tsx`) and the sky map (`src/pages/SkyMapPage.tsx`,
through `src/lib/skyMapScene.ts`). It ships with the app, so neither chart calls any outside service.

| What | Contents | Size |
| --- | --- | --- |
| `SKY_STARS` | 2,850 stars to magnitude 5.5: RA (degrees), Dec (degrees), visual magnitude, J2000 | about 54 KB |
| `SKY_CONSTELLATION_LINES` | IAU stick figures of the 88 constellations, as RA/Dec polylines | about 12 KB |
| `SKY_CONSTELLATION_LABELS` | 89 name positions (Serpens has two), ranked by prominence | about 4 KB |

The whole file is 71 KB, 25 KB gzipped. Only lazily loaded pages import it (the Planner, Control and the sky
map), so it is fetched with the first of them a visit opens, not with the app.

## Source and license

Derived from the data files of [d3-celestial](https://github.com/ofrohn/d3-celestial) by Olaf Frohn
(`stars.6.json`, `constellations.lines.json`, `constellations.json`), which are released under the
BSD 3-Clause License:

> Copyright (c) 2015, Olaf Frohn. All rights reserved.
>
> Redistribution and use in source and binary forms, with or without modification, are permitted provided
> that the following conditions are met:
>
> 1. Redistributions of source code must retain the above copyright notice, this list of conditions and the
>    following disclaimer.
> 2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the
>    following disclaimer in the documentation and/or other materials provided with the distribution.
> 3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or
>    promote products derived from this software without specific prior written permission.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED
> WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A
> PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY
> DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
> PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
> HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
> NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
> POSSIBILITY OF SUCH DAMAGE.

d3-celestial in turn takes its stars from XHIP, an extended Hipparcos compilation (Anderson & Francis 2012,
VizieR V/137D), and its constellation figures and name positions from the IAU constellation pages, with
changes of its own. No Stellarium data is used: Stellarium's catalogs are GPL and cannot be bundled here.

Earlier copies of the header in `skyChartData.ts` named the license BSD 2-Clause; d3-celestial's `LICENSE`
file is the 3-Clause text above.
