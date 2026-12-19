# PixInsight connector

The Nebulis Connector is a PixInsight script that talks to your Nebulis server. From inside PixInsight it can:

- **Library & Download**: browse your objects and download their raw sub-frames. Tick the nights and the filters you want, and keep **Kept sub-frames only** on to leave out the frames you rejected or that Frame Analysis graded bad. The nights already in your lights folder are marked *downloaded* and come unticked, so the usual run ("two new nights, then WBPP again") is one click; **Tick all** and **Tick new only** switch between the two. After a few clear nights, **Fetch new nights**, next to **Refresh**, does it for every object at once: for each object with sub-frames in its lights folder, it finds the nights taken since its last night on disk, lists them with their size, and asks before downloading them one object after the other, with every filter, the **Kept sub-frames only** choice and, when ticked, the matching calibration. An older night left out on purpose, or the other filters of a night already started, stay as they are; an object never downloaded is left for a first download by hand. Files arrive in `lights/<night>/<filter>/`, two at a time by default (Settings → *Sub-frames downloaded at once*, 1 to 4). A file already there at the same size is skipped, and a cut transfer resumes, so running it again only fetches what is missing. **Stop** ends the transfers under way at once; their `.part` files resume next time. An object shot through several telescopes, cameras or reducers comes down in one folder per rig, named as in *Export for stacking* (`<object>/RIG_<rig>/lights/…` and `RIG_<rig>/calibrations/…`), so WBPP never mixes two optical trains; one rig keeps the plain layout. Next to **Download**, a line says how many files and how much the ticked nights and filters will bring, leaving out what is already there, and the room left on the disk; it turns red when the disk is short, and **Download** then asks before starting. A progress bar under the log shows files, calibration sets, size, speed and time left. **As one zip** has the server build a zip instead, which the connector unpacks (the older way, worth it over a slow link since the zip is compressed). **With matching darks, flats and bias** (on by default) also fetches the calibration sets Nebulis matches to those lights, the same choice as *Export for stacking* in the web app, into `calibrations/<darks|flats|flat-darks|bias>/<set>/`, and lists in the log what is missing or worth a look. With it on, opening the **Calibration Library** tab also ticks those sets there for the selected object, so you can review them or download them on their own. The object list finds an object by its name, catalog number, alias or nickname.
- **Calibration Library**: list your darks, flats, bias and flat-darks, suggest the ones that match your lights, and download them. A set of flats shot through several filters (a DWARF `CALI_FRAME` set) or camera angles shows one row per filter and angle, as the stacking plan splits it (`shares` in `GET /library/calibrations`): each row downloads only its flats, and the selected object's lights tick only their filter's row. A set or flat with no exposure in its name shows `-`.
- **Project Sync**: **Publish the finished picture** sends the active image window to the object as a processed image (JPEG for display, or 16-bit TIFF), with a title and the nights it was made from (at first the nights downloaded into the object's folder, read from its `manifest.json`, or the nights ticked in Library & Download before any download; a tick changed by hand stays), and can mark the object *Processed*. **With its processing history** (on by default, kept in Settings) sends the processes applied to the picture, in order, as its notes: what its file brought (`initialProcessing`), then what was applied since it was opened, such as `Processed in PixInsight: ImageIntegration > SPCC > HistogramTransformation x2`. The notes show in the picture's details in Nebulis, and on the processing run when several nights are ticked. Process names only for now: their parameters would need a field of their own on the server. A picture with an astrometric solution (ImageSolver, WBPP) is checked first: when the object picked in the list is not in its field (its center further from the object than the picture's center-to-corner distance plus half the object's size), the connector says how far and asks before publishing. A picture without a solution, or an object that moves, publishes as before. It also stores process icons (`.xpsm`), `.pxiproject` files or a `.zip` of a whole project with the object, under *Project archives* (the same place the web app shows them). Publishing and uploading need an **admin** key.

**? Help**, next to **⚙ Settings** in the header, opens the connector's own guide, one topic per part of it. Its text is `CONNECTOR_HELP` in `NebulisCore.js`; a test checks that every control it names in bold exists in the dialog.

## Set up

1. **Turn it on.** Settings → Integrations → PixInsight integration, then save. It is off by default; while off, `/plugins/pixinsight/` answers 404.
2. **Add the repository in PixInsight.** Resources → Updates → Manage Repositories → Add, and paste the URL shown under the switch (`http://<server>:<port>/plugins/pixinsight/`, keep the trailing slash). Then Resources → Updates → Check for Updates, apply, and restart PixInsight. The connector is versioned with Nebulis, so a Nebulis upgrade offers a matching connector.
3. **Create an API key.** Settings → API keys → New key. Copy it; it is shown once.
4. **Connect.** In PixInsight: Script → Nebulis → Nebulis Connector → Settings. **Find** looks for Nebulis servers on your network and fills in the address (or type it: `http://<server>:<port>`, not the repository URL). Paste the key and test the connection.

No repository? You can also download `NebulisConnector.js` and `NebulisCore.js` from `/plugins/pixinsight/`, put both in the same folder (the first includes the second), and add that folder through Script → Feature Scripts.

## Requirements

- PixInsight 1.8.9 or 1.9.x.
- The `curl` command on the machine running PixInsight (included with Windows 10 and later, macOS and most Linux systems). Uploads, downloads and API calls go through it. The API key is passed to curl through a temporary file, not on the command line.
- For **As one zip** only: `tar` (Windows 10+, macOS) or `unzip` (most Linux) to unpack the sub-frames. If neither works the zip is left in the folder for you to unpack.
- Without curl, files come down through PixInsight's own transfer, one at a time, which cannot resume a cut file: it starts that file again.
- For **Find** only: PowerShell (Windows), or Perl or Python 3 (macOS, Linux; macOS ships Perl). PixInsight scripts cannot use UDP, so one of these sends the discovery request (UDP port 47890; in Docker, publish `47890/udp`). Without them, type the address.

## WBPP

The connector lays the files out for WBPP but does not open it. WBPP is a script, and PixInsight gives a script no supported way to open another one with files loaded:

- WBPP's command-line automation (`run -a="automationMode=true" -a="dir=…"`) adds the folders and then **runs the whole pipeline at once**, with the settings WBPP last saved and no window to review them. A script cannot issue that `run` command itself; it would have to go through PixInsight's IPC (`PixInsight -x=<file>.scp`), queued behind the connector.
- A WBPP process icon can carry its files, but in WBPP's internal `groups` format, which changes between WBPP versions.

So, after a download: open WBPP, click **+ Directory** and pick the `lights` folder, then again with the `calibrations` folder (with several rigs, one `RIG_…` folder's pair at a time). Not the object's folder: WBPP adds a folder's whole tree, and that one also holds `processing_project`. WBPP sorts lights, darks, flats and bias by their FITS headers (`IMAGETYP`, `FILTER`, `EXPTIME`). In the connector, **Copy path**, under the object's details, puts the lights folder on the clipboard, to paste in WBPP's folder dialog, and **Show folder** opens the object's folder in Finder, Explorer or the file manager (`open`, `explorer`, `xdg-open`). The clipboard goes through `pbcopy` (then `osascript`) on macOS, PowerShell on Windows, and `wl-copy`, `xclip` or `xsel` on Linux, whichever is there.

## Scripts and agents

The connector can be driven without its window, by another PixInsight script or by an agent going through an MCP server such as [pixinsight-connector](https://github.com/mxcoppell/pixinsight-connector). It uses the server and API key saved in the connector's Settings, so a caller never handles the key: set them once in the dialog.

### Where it is

PixInsight installs the repository's package into its own folder, under `src/scripts/Nebulis/`:

| System | Folder |
|---|---|
| macOS | `/Applications/PixInsight/src/scripts/Nebulis/` |
| Windows | `C:\Program Files\PixInsight\src\scripts\Nebulis\` |
| Linux | `/opt/PixInsight/src/scripts/Nebulis/` |

From PJSR, `getEnvironmentVariable("PXI_SRCDIR") + "/scripts/Nebulis/NebulisCore.js"` gives the path wherever PixInsight was installed. Without the repository, download `NebulisCore.js` from `/plugins/pixinsight/NebulisCore.js` on your server and keep it anywhere.

### Loading it

`NebulisCore.js` is the connector without its window: the settings, the API client and `NebulisAPI`. Loading it reads the saved settings, prints nothing and opens nothing. It holds no `#` directive, so it loads both ways:

- From a script file: `#include "/Applications/PixInsight/src/scripts/Nebulis/NebulisCore.js"`.
- From pixinsight-connector: `run_pjsr` with the file in `include` (which runs it before `code`, in the same scope):

```json
{
  "include": ["/Applications/PixInsight/src/scripts/Nebulis/NebulisCore.js"],
  "code": "JSON.stringify(NebulisAPI.status())"
}
```

Check `NebulisAPI.version` (an integer, raised when functions are added and on a breaking change) or `status().apiVersion` before relying on a function. Version 2 added `object`, `analysis`, `review`, `telescopes`, `site` and `snr`.

### Linking to the library

When the Nebulis library is also a drive or a network share on the PixInsight computer, the connector can link to its lights instead of copying them (nebulis-app/nebulis#190). Tick **Link to the library's files when this computer can read them** in Settings and choose the library's folder as this computer sees it: the folder holding one folder per object (`H:\astro`, `/Volumes/astro`). It stays in PixInsight's settings; the server never sends a path.

For each light to fetch, the connector puts the server's library path under that folder. When the file is there at the size the server lists, it gets a link at its usual place, `lights/<night>/<filter>/<file>`, so the layout, **+ Directory** in WBPP and `manifest.json` stay the same. Otherwise it is downloaded as before. In particular:

- **Corrected headers.** The server corrects a copy's `FILTER` and `IMAGETYP` (#160). The connector reads the original's header and applies the same rule: a light that would be corrected is downloaded, so WBPP groups it with the others. XISF and compressed files are served as they are, so they are linked.
- **Which link.** A symbolic link first, then a hard link (one volume only, but no special rights on Windows), then a download. On Windows, symbolic links need Developer Mode, so links to a network share need it too; without it, those lights are downloaded and the log says so.
- **Read-only.** Nothing writes to the library: a link replaced by a new download is removed, never its target. Don't edit the files in the lights folder in place (a script that rewrites headers there would rewrite the library's own file); WBPP writes its output elsewhere.
- **What is left out.** Files of a linked folder (`@src/…` paths) live outside the library and are downloaded. Calibration sets still come as zips.

`manifest.json` notes how many lights were linked (`download.linkedFiles`), and the summary and the size line count them.

### NebulisAPI

Every function takes plain arguments and returns plain JSON. An object (`ref`) is its id, or its name, catalog number, alias or nickname in any spacing (`"NGC 6888"`, `"ngc6888"`, `"Crescent"`). A name that fits several objects is refused with their ids.

| Function | Returns |
|---|---|
| `status()` | `{ apiVersion, connectorVersion, server: { url, version }, user: { username, displayName, role } }`. `role` is `admin` or `viewer`; `user` is null with an old shared key. |
| `objects(search?)` | The library's objects, or those the search finds, as the dialog's search does. |
| `sessions(ref, { dest?, keptOnly? })` | `{ object, folder, sessions }`: each night with its filters, exposures and integration, and `downloaded` when all its sub-frames are in the lights folder already. |
| `plan(ref, { dates?, filters?, includeNotKept?, precalibrated? })` | The stacking plan, as *Export for stacking* builds it, plus `calibration`: the sets to fetch and what is missing or doubtful. |
| `subframes(ref, { dates?, filters?, keptOnly?, dest? })` | `{ object, folder, files, missing }`: each file with `localPath` (where a download puts it) and `onDisk`. |
| `download(ref, options)` | See below. |
| `estimate(ref, options)` | What `download` with the same options would bring, without downloading: `{ lights: { files, bytes, here }, calibration: { sets, files, bytes, here }, files, bytes, disks, enough }`. `disks` gives, for each disk the files go to, the bytes needed and the `free` room; `enough` is false when one is short, null when the system does not say (`df` on macOS and Linux, PowerShell on Windows). |
| `newNights(options)` | The new nights of every object downloaded here, as **Fetch new nights** finds them, without downloading: `{ objects: [{ object, nights, files, bytes }], files, bytes, checked, errors }`. Options: `{ keptOnly }`. |
| `fetchNewNights(options)` | Downloads them, one object after the other, as **Fetch new nights** does. Options: `{ keptOnly, calibrations, onProgress, isCancelled, onLog }`. Returns `{ plan, objects: [{ object, nights, result \| error }], stopped, progress }`, `result` being what `download` returns. |
| `images(ref)`, `projects(ref)` | The processed images and project archives already stored, to avoid sending one twice. |
| `publish(viewId, ref, { title?, nights?, format?, markProcessed?, history?, allowLinear?, allowOtherObject? })` | Publishes a view (the active window's when `viewId` is null), as *Publish the finished picture* does. One night files it under that night, several under the last with a processing run tying them, none under the object. `format` is `"jpeg"` (default) or `"tiff"` (16-bit). The processes applied to the view go as the picture's notes (`history`, the returned text), unless `history` is false. A linear view is refused unless `allowLinear`. A view whose astrometric solution does not show the object is refused (`OTHER_OBJECT`) unless `allowOtherObject`. |
| `uploadProject(path, ref, { title?, notes?, software? })` | Stores a `.zip`, `.xpsm` or `.pxiproject` under *Project archives*. From 64 MB up it goes in parts through `/uploads` (see [CHUNKED_UPLOADS.md](CHUNKED_UPLOADS.md)), with its sha256 checked: an upload that was cut or stopped sends only the missing parts next time. A server without `/uploads` gets one POST. |
| `object(ref)` | `{ id, catalogId, name, type, constellation, ra, dec, sizeArcmin, magnitude, aliases, nicknames, primaryTelescopeId, telescopeIds, processingStatus, sessionCount, lastSessionDate }`. |
| `analysis(ref, { dates?, dest? })` | Frame Analysis, night by night: `{ object, folder, nights, stopped }`. See below. |
| `review(ref, decisions, { dest? })` | Keeps or rejects frames, as the Frame Analysis list does. See below. |
| `telescopes()` | Each telescope: `{ id, name, model, kind, color, archived, sessionCount, rig, usedFilters, opticalConfigs, activeOpticalConfigId }`. How Nebulis reaches it (address, share, user, password, paths) is never returned. |
| `site()` | The active observing site: `{ id, name, latitude, longitude, timezone, minAltitude, bortleClass, darkness }`. |
| `snr(ref)` | The signal-to-noise per filter, as the object's Integration card shows it: `{ object, goal, filters: [{ filter, snr, goal, hoursLeft, frames, measuredFrames, exposureSec, perHour }] }`. Rejected frames are left out; `measuredFrames` counts the frames in which the object itself was measured, which needs its position and the frame's, so it can be lower than Frame Analysis's `measured`. |

`dates` defaults to every night of the object; `filters` (empty: all) and `keptOnly` (default true) work as the ticks in the dialog; `dest` replaces `<download folder>/<object>`. A filter goes by two names: the one its files carry (`filter`, as `sessions()` lists it, e.g. `Halpha`) and the canonical one the stacking plan and `manifest.json` group them under after the filter aliases (`planFilter` of each file, e.g. `Ha`). `filters` takes either.

`download(ref, options)` runs the same download as the **Download** button: `lights/<night>/<filter>/`, `calibrations/<darks|flats|flat-darks|bias>/<set>/`, one `RIG_…` folder each with several rigs, files already there skipped, cut files resumed from their `.part`, and `manifest.json` (below). Options: `dest`, `dates`, `filters`, `keptOnly`, `calibrations` (default true), `parallel` (1 to 4, default from Settings), `precalibrated`, `link` and `libraryDir` (see *Linking to the library* below; both default from Settings). It returns `{ object, folder, lightsFolder, calibrationsFolder, rigs, lights, calibration, issues, manifests, stopped, progress }`:

- `lights`: `skipped` (already there at the right size), `total` (what was left to fetch, so `total + skipped` is the whole pick), `downloaded`, `failed` (each with its `reason`), `notFetched`, `cut`, and with linking on, `linked` (lights linked to the library) and `linkFailed` (lights downloaded because no link could be made).
- `calibration`: `needed` (false when every group is already calibrated, as with Telescope.live data: nothing is fetched then), `downloaded`, `here`, `failed`, `notUnpacked`; `issues`: each missing or doubtful match, with `code`, `night`, `filter` and, for a missing dark or flat, the `nearest` set and what keeps it out.

`analysis(ref, options)` reads what Frame Analysis has measured; it never starts a measure (the web app does, or the server on its own after an import). Each night is `{ date, measured, total, graded, reference, frames }`: `reference` is what a typical frame of the night looks like, `graded` is false for the Sun, Moon and planets. Each frame is `{ path, name, night, filter, timestamp, metrics, verdict, review, kept, localPath }`:

- `metrics`: stars, `fwhm`, `elongation`, `background`, `noise`, `gradient`, `peakSNR`, `signal`, `streak`…; null until the frame is measured.
- `verdict`: `{ score, grade, flags, reasons }`, `grade` being `good`, `fair` or `bad` and `flags` what was seen (clouds, trails, soft focus, a streak, noise); null until measured.
- `review`: the user's own call, `"keep"`, `"reject"` or null; `kept`: whether a stack takes the frame (the review, else not graded bad).
- `localPath`: where `download()` puts it, so a script can match a frame it has on disk. Pass the same `dest` as the download when it went elsewhere than the default folder.

It takes `isCancelled()` (asked between nights) and `onProgress({ done, total, night })`.

`review(ref, decisions, options)` takes `[{ frame, keep }]`: `frame` is the frame's library `path`, or where a download put it (either slash): its `localPath`, or the same file in another folder, as long as the path keeps the download's own end, `[RIG_…/]lights/<night>/<filter>/<file>`. `keep` is true, false, or null to follow the grade again. It returns `{ updated: [{ frame, path, keep }], unmatched: [{ frame, message }] }`: a frame that is not a sub-frame of the object, or a `keep` of another kind, is left out and listed in `unmatched` without stopping the others. The decisions are the same as in the web app, so `plan()`, `subframes()` and `download()` then leave the rejected frames out (unless `keptOnly: false` or `includeNotKept`). Up to 500 frames go in one request.

```js
// Reject the frames Frame Analysis graded bad on one night, then plan without them
var a = NebulisAPI.analysis("NGC 6888", { dates: ["2026-09-14"] });
var bad = a.nights[0].frames.filter(function (f) { return f.verdict && f.verdict.grade === "bad"; });
NebulisAPI.review("NGC 6888", bad.map(function (f) { return { frame: f.localPath, keep: false }; }));
JSON.stringify(NebulisAPI.plan("NGC 6888", { dates: ["2026-09-14"] }).groups.length);
```

Publishing, uploading and reviewing need an admin key. A viewer key gets `FORBIDDEN`, with the message the dialog shows.

### Progress and stop

`download`, `publish` and `uploadProject` take three callbacks, so any MCP server can wire its own hooks:

- `onProgress(view)`: `filesDone`, `filesTotal`, `setsDone`, `setsTotal`, `failed`, `bytesDone`, `bytesTotal`, `bytesPerSec`, `secondsLeft`, `fraction` (0 to 1) and `text` (what the dialog's bar says), at most four times a second.
- `isCancelled()`: asked between files and while transfers run. A stopped download keeps its `.part` files and a stopped upload its parts on the server; running the same call again resumes.
- `onLog(text)`: each line the dialog's log would show.

Without them, the progress (every 5 seconds) and the log go to PixInsight's console. PixInsight's own Pause and Abort still work: the transfers let it process its events.

With pixinsight-connector, run long jobs with `async` and hand its hooks over:

```js
// code of a run_pjsr call with "async": true and NebulisCore.js in "include"
var r = NebulisAPI.download("NGC 6888", {
   dates: ["2026-09-14", "2026-09-15"],
   onProgress: function (v) { mcpProgress(v.text); },
   isCancelled: function () { return mcpCancelRequested(); }
});
JSON.stringify({ downloaded: r.lights.downloaded, failed: r.lights.failed.length, folder: r.folder, issues: r.issues.length });
```

### Errors

A failure throws an `Error` with `code` and `status`: the server's code with its HTTP status (`UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `UPLOAD_INCOMPLETE`…), or the connector's own with status 0, as the server never saw the request or never answered (`AMBIGUOUS`, `NO_NIGHTS`, `LINEAR_IMAGE`, `OTHER_OBJECT`, `BAD_ARGUMENT`, `NETWORK_ERROR`). `JSON.stringify(err)` gives `{ code, status, message }`. Nothing opens a message box.

Nebulis limits how often a client may call it. The sub-frame list, calibration and ZIP downloads share the tightest limit: 30 calls a minute. When the server answers `RATE_LIMITED` (429), the connector waits and tries again, for a little over a minute in all, before it throws. A script that walks the whole library (`sessions()` on every object, for instance) therefore slows down rather than fails.

`run_pjsr` reports an error the code did not catch as its message only. To get the `code`, catch it: `try { … } catch (e) { JSON.stringify(e) }`.

## manifest.json

Each download writes or updates `manifest.json` in the object's folder, so the next tool (a WBPP helper, a documentation generator, an agent) knows what is there without opening every FITS header. With several rigs there is also one in each `RIG_…` folder, holding that rig's groups only, as in *Export for stacking*.

It is the stacking plan, the same JSON as the `manifest.json` of *Export for stacking*, so one reader handles both:

- `objectId`, `nights`, `includeNotKept`, `precalibrated`, `unmeasuredByNight`.
- `groups`: lights stacked together (night, filter, exposure, gain, binning, offset, camera angle, camera, telescope, `frames` and `kept`), each with the calibration set matched to it (`dark`, `flat`, `flatDark`, `bias`: name, key, file count, settings) and its `issues` (`code`, `severity`, and for a missing dark or flat the `nearest` set and what keeps it out).
- `rigs` (several rigs) or `rig` (in a rig's folder): the rig's label, folder, telescope, camera and nights.
- `totals`: lights, frames left out, calibration frames, bytes, errors and warnings, counted over `groups`.

The connector adds:

- `objectName`.
- `download`: the latest run: `tool`, `connectorVersion`, `serverVersion`, `downloadedAt`, `nights`, `filters` (by their canonical names; empty: all) and `keptOnly`.
- `downloads`: every run, oldest first.

A later download updates it instead of starting over: the groups of the nights and filters it fetched are replaced, the others stay. Only the downloaded filters are listed. A stopped download leaves it as it was.

## API keys

- A key acts as its owner, with the owner's role. Demoting a user demotes their keys; deleting a user deletes them.
- Keys cannot create or revoke keys. Use a signed-in browser session for that.
- Revoke a key in Settings → API keys. Admins can see and revoke everyone's.
- Send a key as `X-API-Key: neb-…` (or `Authorization: Bearer neb-…`) to use the HTTP API from your own scripts.

## For maintainers

- The connector is two files in `server/assets/pixinsight/`, shipped together in the same folder:
  - `NebulisCore.js`: the saved settings, the API client, LAN discovery and the helpers that plan where files go. No window, no menu entry, no `main()`; loading it reads the saved settings and prints nothing, so another script can `#include` it.
  - `NebulisConnector.js`: the dialog and `main()`. It includes the core with `#include "NebulisCore.js"`.
- The server pins the core's `NEBULIS_VERSION` to the app version when it serves it.
- It can't run in CI. `tests/backend/pixinsightContract.test.ts` is the guard: it lists every endpoint the script calls and checks every response field it reads. If you change an API shape that test covers, update the script in the same commit.
- Release builds (Windows, macOS) stage both scripts as `assets/pixinsight/NebulisConnector.pjsr` and `NebulisCore.pjsr` next to the bundled server, because `pkg` would otherwise try to compile them as Node JavaScript. See `scripts/build-win.mjs` and `scripts/build-mac.mjs`.
