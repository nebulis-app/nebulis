# PixInsight connector

The Nebulis Connector is a PixInsight script that talks to your Nebulis server. From inside PixInsight it can:

- **Library & Download**: browse your objects and download their raw sub-frames. Tick the nights and the filters you want, and keep **Kept sub-frames only** on to leave out the frames you rejected or that Frame Analysis graded bad. The nights already in your lights folder are marked *downloaded* and come unticked, so the usual run ("two new nights, then WBPP again") is one click; **Tick all** and **Tick new only** switch between the two. Files arrive in `lights/<night>/<filter>/`, two at a time by default (Settings → *Sub-frames downloaded at once*, 1 to 4). A file already there at the same size is skipped, and a cut transfer resumes, so running it again only fetches what is missing. **Stop** ends the transfers under way at once; their `.part` files resume next time. An object shot through several telescopes, cameras or reducers comes down in one folder per rig, named as in *Export for stacking* (`<object>/RIG_<rig>/lights/…` and `RIG_<rig>/calibrations/…`), so WBPP never mixes two optical trains; one rig keeps the plain layout. A progress bar under the log shows files, calibration sets, size, speed and time left. **As one zip** has the server build a zip instead, which the connector unpacks (the older way, worth it over a slow link since the zip is compressed). **With matching darks, flats and bias** (on by default) also fetches the calibration sets Nebulis matches to those lights, the same choice as *Export for stacking* in the web app, into `calibrations/<darks|flats|flat-darks|bias>/<set>/`, and lists in the log what is missing or worth a look. With it on, opening the **Calibration Library** tab also ticks those sets there for the selected object, so you can review them or download them on their own. The object list finds an object by its name, catalog number, alias or nickname.
- **Calibration Library**: list your darks, flats, bias and flat-darks, suggest the ones that match your lights, and download them.
- **Project Sync**: **Publish the finished picture** sends the active image window to the object as a processed image (JPEG for display, or 16-bit TIFF), with a title and the nights it was made from, and can mark the object *Processed*. It also stores process icons (`.xpsm`), `.pxiproject` files or a `.zip` of a whole project with the object, under *Project archives* (the same place the web app shows them). Publishing and uploading need an **admin** key.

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

So, after a download: open WBPP, click **+ Directory** and pick the `lights` folder, then again with the `calibrations` folder (with several rigs, one `RIG_…` folder's pair at a time). Not the object's folder: WBPP adds a folder's whole tree, and that one also holds `processing_project`. WBPP sorts lights, darks, flats and bias by their FITS headers (`IMAGETYP`, `FILTER`, `EXPTIME`).

## manifest.json

Each download writes or updates `manifest.json` in the object's folder, so the next tool (a WBPP helper, a documentation generator, an agent) knows what is there without opening every FITS header. With several rigs there is also one in each `RIG_…` folder, holding that rig's groups only, as in *Export for stacking*.

It is the stacking plan, the same JSON as the `manifest.json` of *Export for stacking*, so one reader handles both:

- `objectId`, `nights`, `includeNotKept`, `precalibrated`, `unmeasuredByNight`.
- `groups`: lights stacked together (night, filter, exposure, gain, binning, offset, camera angle, camera, telescope, `frames` and `kept`), each with the calibration set matched to it (`dark`, `flat`, `flatDark`, `bias`: name, key, file count, settings) and its `issues` (`code`, `severity`, and for a missing dark or flat the `nearest` set and what keeps it out).
- `rigs` (several rigs) or `rig` (in a rig's folder): the rig's label, folder, telescope, camera and nights.
- `totals`: lights, frames left out, calibration frames, bytes, errors and warnings, counted over `groups`.

The connector adds:

- `objectName`.
- `download`: the latest run: `tool`, `connectorVersion`, `serverVersion`, `downloadedAt`, `nights`, `filters` (empty: all) and `keptOnly`.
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
