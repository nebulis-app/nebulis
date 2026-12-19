// ----------------------------------------------------------------------------
// Nebulis Astrophotography Connector for PixInsight: core
// ----------------------------------------------------------------------------
// File: NebulisCore.js
// Description: Everything of the connector that opens no window: the saved settings,
//              the Nebulis API client, LAN discovery, and the helpers that plan where
//              sub-frames and calibration masters go. NebulisConnector.js includes it
//              and adds the dialog.
//
//              Another script, or an agent going through an MCP server, can include
//              this file alone: loading it reads the saved settings (server, API key,
//              folders) as the dialog does, writes nothing to the console and opens
//              nothing. Then NebulisAPI (at the end of this file) does the rest:
//
//                 #include "/path/to/src/scripts/Nebulis/NebulisCore.js"
//                 console.writeln(JSON.stringify(NebulisAPI.status()));
//
//              (With pixinsight-connector: run_pjsr with this file in `include`.)
//
//              It has no #feature-id, so it does not appear in the Script menu.
//
// Compatibility: PixInsight >= 1.8.9 and PixInsight 1.9.x (macOS, Linux, Windows)
// Author: Nebulis Team
// License: MIT
// ----------------------------------------------------------------------------

// No #include or other directive here: an MCP server's run_pjsr evaluates included files as they are,
// without PixInsight's preprocessor. The DataType values below are pjsr/DataType.jsh's; a script that
// includes that header first (as NebulisConnector.js does) gets its own.

var DT_Boolean = (typeof DataType_Boolean !== "undefined") ? DataType_Boolean : 0;
var DT_Int32 = (typeof DataType_Int32 !== "undefined") ? DataType_Int32 : 5;
var DT_Double = (typeof DataType_Double !== "undefined") ? DataType_Double : 10;
var DT_String = (typeof DataType_String !== "undefined") ? DataType_String : 13;
var DT_ByteArray = (typeof DataType_ByteArray !== "undefined") ? DataType_ByteArray : 15;

var NEBULIS_VERSION = "2.1.0";
var SETTINGS_MODULE = "Nebulis";

function processUIMessages() {
   if (typeof CoreApplication !== "undefined" && typeof CoreApplication.processEvents === "function") {
      CoreApplication.processEvents();
   } else if (typeof processEvents === "function") {
      processEvents();
   }
}

function sleepMs(ms) {
   if (typeof System !== "undefined" && typeof System.msleep === "function") {
      System.msleep(ms);
   } else if (typeof msleep === "function") {
      msleep(ms);
   }
}

// The file's name without its folder. No regular expression here: PixInsight's preprocessor reads
// the two slashes of a pattern like /^.*\// as the start of a comment.
function fileBaseName(filePath) {
   var path = String(filePath).split("\\").join("/");
   return path.substring(path.lastIndexOf("/") + 1);
}

function getFileSize(filePath) {
   try {
      if (typeof FileInfo !== "undefined") {
         var fi = new FileInfo(filePath);
         if (typeof fi.size === "number") return fi.size;
      }
      if (typeof File !== "undefined" && File.exists(filePath)) {
         var f = new File;
         f.openForReading(filePath);
         var s = f.size;
         f.close();
         return s;
      }
   } catch (e) {}
   return 0;
}

// ----------------------------------------------------------------------------
// Sub-frame download helpers (pure: tests/backend/pixinsightContract.test.ts runs them in Node)
// ----------------------------------------------------------------------------

/** "Astro, HO (60s, 120s)" for a night from GET /library/objects/:id/sessions (`filters[]`, `exposures[]`). */
function sessionFilterText(sess) {
   var filters = (Array.isArray(sess.filters) && sess.filters.length > 0) ? sess.filters : (sess.filter ? [sess.filter] : []);
   var exposures = Array.isArray(sess.exposures) ? sess.exposures : (sess.exposureSec ? [sess.exposureSec] : []);
   var text = filters.length > 0 ? filters.join(", ") : "No filter";
   if (exposures.length > 0) {
      var parts = [];
      for (var i = 0; i < exposures.length; ++i) parts.push(exposures[i] + "s");
      text += " (" + parts.join(", ") + ")";
   }
   return text;
}

/** Lower case, without spaces or punctuation: "NGC 6888", "ngc6888" and "NGC-6888" all read "ngc6888". */
function searchKey(text) {
   return String(text || "").toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]+/g, "");
}

/**
 * Whether an object from GET /library/objects answers a search: its name, catalog id, folder,
 * aliases (other catalog ids), nicknames, constellation or type.
 */
function objectMatchesSearch(obj, term) {
   var key = searchKey(term);
   if (key.length === 0) return true;
   var fields = [obj.name, obj.displayName, obj.id, obj.catalogId, obj.folderName, obj.constellation, obj.type];
   var lists = [obj.aliases, obj.nicknames];
   for (var l = 0; l < lists.length; ++l) {
      if (Array.isArray(lists[l])) fields = fields.concat(lists[l]);
   }
   for (var i = 0; i < fields.length; ++i) {
      if (searchKey(fields[i]).indexOf(key) !== -1) return true;
   }
   return false;
}

/**
 * The object list's tooltip: the full name, which a narrow column cuts ("Cresc…ebula"), then the
 * object's other names (display name, catalog number, aliases, nicknames), each once.
 */
function objectToolTip(obj) {
   var name = String(obj.name || obj.displayName || obj.id || "");
   var seen = [searchKey(name)];
   var others = [];
   var candidates = [obj.displayName, obj.catalogId]
      .concat(Array.isArray(obj.aliases) ? obj.aliases : [], Array.isArray(obj.nicknames) ? obj.nicknames : []);
   for (var i = 0; i < candidates.length; ++i) {
      var text = String(candidates[i] || "").trim();
      var key = searchKey(text);
      if (key.length === 0 || seen.indexOf(key) !== -1) continue;
      seen.push(key);
      others.push(text);
   }
   return others.length > 0 ? name + "\n" + others.join(", ") : name;
}

/**
 * The server address from what was typed in Settings: people often paste the update repository's
 * URL (`…/plugins/pixinsight/`) or an API URL, and the connector adds `/api/v1/…` itself.
 */
function serverBaseUrl(typed) {
   var url = String(typed || "").trim() || "http://localhost:3002";
   url = url.replace(/\/+$/, "");
   url = url.replace(/\/plugins\/pixinsight(\/.*)?$/i, "");
   url = url.replace(/\/api(\/v1)?(\/.*)?$/i, "");
   return url.replace(/\/+$/, "");
}

/** Folder of each calibration type, inside the calibrations folder. */
var CALIBRATION_FOLDERS = { dark: "darks", flat: "flats", flatDark: "flat-darks", bias: "bias" };

var CALIBRATION_ISSUES = {
   no_dark: "no dark",
   dark_temp_far: "dark at another temperature",
   dark_expired: "old dark",
   dark_unknown_settings: "dark of unknown exposure, gain or temperature",
   no_flat: "no flat",
   flat_other_night: "flat from another night",
   flat_other_angle: "flat at another camera angle",
   no_flat_calibration: "no dark or bias for the flat",
   bias_expired: "old bias",
   unknown_settings: "settings not in the headers"
};

/**
 * The calibration sets the server matched to these lights (POST …/stacking-export/plan, the same
 * matching as the web app's Export for stacking), each set once however many groups use it, and
 * what is missing or doubtful. `filters` (empty: all) keeps the groups of the ticked filters.
 * When the plan splits the lights into several rigs, each set carries its rig's folder (`rig`)
 * and a set two rigs share comes once per rig, so each rig's folder stands on its own.
 */
/**
 * A light's download as WBPP should read it: FILTER under the plan's filter name and IMAGETYP "Light Frame", in the
 * copy only (the server keeps the file's size). An older firmware's "Duo-Band" and a newer one's "HO" then group as one.
 */
function lightFits(file) {
   return { frameType: "light", filter: (file && (file.planFilter || file.filter)) || null };
}

/** `/library/file` for `libPath`, asking for the copy's FILTER and IMAGETYP when `fits` says what the frame is. */
function libraryFileEndpoint(libPath, fits) {
   var url = "/api/v1/library/file?path=" + encodeURIComponent(libPath);
   if (fits && fits.frameType) url += "&frameType=" + encodeURIComponent(fits.frameType);
   if (fits && fits.filter) url += "&filter=" + encodeURIComponent(fits.filter);
   return url;
}

function calibrationBundlesFor(plan, filters) {
   var out = { bundles: [], problems: [], groups: 0 };
   var seen = {};
   var rigFolders = {};
   var rigs = (plan && Array.isArray(plan.rigs) && plan.rigs.length > 1) ? plan.rigs : [];
   for (var r = 0; r < rigs.length; ++r) rigFolders[rigs[r].id] = rigs[r].folder;
   var groups = (plan && Array.isArray(plan.groups)) ? plan.groups : [];
   var types = ["dark", "flat", "flatDark", "bias"];
   for (var g = 0; g < groups.length; ++g) {
      var grp = groups[g];
      if (filters && filters.length > 0 && filters.indexOf(grp.filter) < 0) continue;
      if (grp.precalibrated) continue;
      out.groups++;
      for (var t = 0; t < types.length; ++t) {
         var cal = grp[types[t]];
         if (!cal) continue;
         var rig = (grp.rig && rigFolders[grp.rig]) || null;
         // The plan splits a set of flats by filter and camera angle: each share is its own download.
         var share = { filter: cal.filter === undefined ? null : cal.filter,
                       cameraAngleDeg: cal.cameraAngleDeg === undefined ? null : cal.cameraAngleDeg };
         var id = types[t] + "|" + (cal.scope || "") + "|" + cal.folderName + "|" + cal.key + "|" + (share.filter || "") + "|" +
                  (share.cameraAngleDeg === null ? "" : share.cameraAngleDeg) + "|" + (rig || "");
         if (seen[id]) continue;
         seen[id] = true;
         out.bundles.push({ type: types[t], name: cal.name, scope: cal.scope, folderName: cal.folderName, key: cal.key,
                            share: share, fileCount: cal.fileCount, bytes: cal.bytes, rig: rig, groupFilter: grp.filter || null });
      }
      // Several groups of one night and filter (another gain, another rig) can raise the same issue: say it once.
      var issues = Array.isArray(grp.issues) ? grp.issues : [];
      for (var i = 0; i < issues.length; ++i) {
         var text = grp.night + " / " + (grp.filter || "No filter") + ": " +
                    (CALIBRATION_ISSUES[issues[i].code] || String(issues[i].code).replace(/_/g, " "));
         if (seen["issue|" + issues[i].severity + "|" + text]) continue;
         seen["issue|" + issues[i].severity + "|" + text] = true;
         out.problems.push({ severity: issues[i].severity, text: text, code: issues[i].code, night: grp.night,
                             filter: grp.filter || null, nearest: issues[i].nearest || null });
      }
   }
   return out;
}

/**
 * The names the stacking plan gives the filters of `files` (listed for a pick of `filters`). A file's filter is
 * the name it carries ("Halpha"), a plan group's the canonical one after the aliases ("Ha"): the server gives
 * each file its `planFilter`, so the groups of the picked filters can be found. All filters (empty) stays all;
 * an older server, which gives no `planFilter`, keeps the names as picked.
 */
function planFiltersOf(files, filters) {
   if (!filters || filters.length === 0) return [];
   var out = [];
   for (var i = 0; i < (files || []).length; ++i) {
      var name = files[i].planFilter || files[i].filter;
      if (name && out.indexOf(name) < 0) out.push(name);
   }
   return out.length > 0 ? out : filters.slice();
}

/** Identifies a calibration set the same way in the plan and in the Calibration Library list. */
/**
 * A set's frame type in the Calibration Library: the folder's, or the set's own when the folder holds several
 * types (a DWARF CALI_FRAME folder is "mixed"), as the server reads it (resolveFrameType).
 */
function calibrationSetType(groupType, setType) {
   return groupType === "mixed" && setType ? setType : groupType;
}

/** "Darks", "Flats", "Flat darks", "Bias": a set's type as the type list names it. */
function calibrationTypeLabel(type) {
   var labels = { dark: "Darks", flat: "Flats", flatDark: "Flat darks", bias: "Bias", mixed: "Calibration (mixed)" };
   return labels[type] || (String(type).charAt(0).toUpperCase() + String(type).slice(1));
}

/** Every filter the files of a set carry, each once, in the order met. */
function calibrationSetFilters(files) {
   var out = [];
   for (var i = 0; i < (files || []).length; ++i) {
      var label = files[i] && files[i].info && files[i].info.filterLabel;
      if (label && out.indexOf(label) < 0) out.push(label);
   }
   return out;
}

function calibrationSetId(cal) {
   return (cal.scope || "") + "::" + (cal.folderName || "") + "::" + (cal.key || "");
}

/**
 * A row of the Calibration Library tab: a whole set, or one filter's and camera angle's share of a set of flats
 * (`share`, as GET /library/calibrations lists them in `shares` and the stacking plan names them).
 */
function calibrationRowId(cal) {
   if (!cal.share) return calibrationSetId(cal);
   var angle = cal.share.cameraAngleDeg;
   return calibrationSetId(cal) + "::" + (cal.share.filter || "") + "::" + (angle === null || angle === undefined ? "" : angle);
}

/**
 * The rows a matched bundle of the stacking plan ticks: its share (with and without the angle, which the list
 * only knows from the file names), or the whole set when the list shows it as one row.
 */
function calibrationRowIdsOf(bundle) {
   var ids = [calibrationSetId(bundle)];
   if (bundle.share) {
      ids.push(calibrationRowId(bundle));
      ids.push(calibrationRowId({ scope: bundle.scope, folderName: bundle.folderName, key: bundle.key,
                                  share: { filter: bundle.share.filter, cameraAngleDeg: null } }));
   }
   return ids;
}

/** An exposure as the tab shows it: "30s", or "-" for a set whose files name none (bias, DWARF flats). */
function calibrationExposureText(sec) {
   return sec === null || sec === undefined || sec === "" ? "-" : sec + "s";
}

/**
 * A set's rows: the set itself, or one row per share when the server splits it (flats of several filters, such as
 * a DWARF CALI_FRAME set, or of several camera angles). A flat calibrates only its own filter, so each row
 * downloads only its share.
 */
function calibrationSetRows(entry, shares) {
   if (!Array.isArray(shares) || shares.length < 2) return [entry];
   var out = [];
   for (var i = 0; i < shares.length; ++i) {
      var sh = shares[i];
      var names = Array.isArray(sh.fileNames) ? sh.fileNames : [];
      var row = {};
      for (var k in entry) row[k] = entry[k];
      var angle = sh.cameraAngleDeg === undefined ? null : sh.cameraAngleDeg;
      row.share = { filter: sh.filter === undefined ? null : sh.filter, cameraAngleDeg: angle };
      row.name = entry.name + (sh.filter ? " " + sh.filter : "") + (angle !== null ? " " + angle + "°" : "");
      row.filter = sh.filter || "";
      row.filters = sh.filter ? [sh.filter] : [];
      row.fileCount = sh.fileCount || names.length;
      row.bytes = sh.bytes || 0;
      row.files = (entry.files || []).filter(function(f) { return names.indexOf(f.name) >= 0; });
      row.groupKey = entry.groupKey + "::" + (sh.filter || "") + "::" + (angle === null ? "" : angle);
      out.push(row);
   }
   return out;
}

/** Hours and minutes, e.g. "12h 30m", from seconds. */
function formatIntegration(sec) {
   if (!sec || sec <= 0) return "-";
   var min = Math.round(sec / 60);
   return min >= 60 ? (Math.floor(min / 60) + "h " + (min % 60) + "m") : (min + "m");
}

/** A size for people: "850 KB", "12.4 MB", "3.21 GB". */
function formatBytes(n) {
   if (!n || n < 0) return "0 MB";
   if (n >= 1024 * 1024 * 1024) return (n / (1024 * 1024 * 1024)).toFixed(2) + " GB";
   if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + " MB";
   return Math.max(1, Math.round(n / 1024)) + " KB";
}

/** A time left: "40 s", "12 min", "2 h 05 min". */
function formatDuration(sec) {
   sec = Math.max(0, Math.round(sec));
   if (sec < 60) return sec + " s";
   var min = Math.round(sec / 60);
   if (min < 60) return min + " min";
   var m = min % 60;
   return Math.floor(min / 60) + " h " + (m < 10 ? "0" : "") + m + " min";
}

/**
 * Where a download stands, for the progress bar: `p` counts what this run fetches (files already
 * on disk are not in it; a failed one leaves `bytesTotal` and counts in `failed`). Returns
 * { fraction (0..1), text }. The fraction follows the bytes when
 * they are known, the count otherwise. Speed and time left show once a second has passed.
 */
function progressText(p, elapsedSec) {
   var parts = [];
   if (p.filesTotal > 0) parts.push(p.filesDone + " / " + p.filesTotal + " files");
   if (p.setsTotal > 0) parts.push(p.setsDone + " / " + p.setsTotal + " calibration sets");
   if (p.failed > 0) parts.push(p.failed + " failed");
   var fraction = 0;
   if (p.bytesTotal > 0) {
      parts.push(formatBytes(p.bytesDone) + " of " + formatBytes(p.bytesTotal));
      fraction = p.bytesDone / p.bytesTotal;
   } else {
      if (p.bytesDone > 0) parts.push(formatBytes(p.bytesDone));
      var count = (p.filesTotal || 0) + (p.setsTotal || 0) - (p.failed || 0);
      if (count > 0) fraction = ((p.filesDone || 0) + (p.setsDone || 0)) / count;
   }
   if (elapsedSec >= 1 && p.bytesDone > 0) {
      var speed = p.bytesDone / elapsedSec;
      parts.push(formatBytes(speed) + "/s");
      if (p.bytesTotal > p.bytesDone) parts.push("about " + formatDuration((p.bytesTotal - p.bytesDone) / speed) + " left");
   }
   return { fraction: Math.max(0, Math.min(1, fraction)), text: parts.length > 0 ? parts.join("  ·  ") : "Preparing the download..." };
}

/** Every filter of these nights, sorted, each once. */
function filtersOfSessions(sessions) {
   var seen = {};
   var out = [];
   for (var i = 0; i < sessions.length; ++i) {
      var list = Array.isArray(sessions[i].filters) ? sessions[i].filters : [];
      for (var j = 0; j < list.length; ++j) {
         if (list[j] && !seen[list[j]]) { seen[list[j]] = true; out.push(list[j]); }
      }
   }
   return out.sort();
}

/** A file or folder name safe on every system PixInsight runs on. */
function safePathPart(name) {
   var clean = String(name || "").replace(/[\\\/:*?"<>|]/g, "_").replace(/^\.+/, "_").trim();
   return clean.length > 0 ? clean : "_";
}

/**
 * Where a listed sub-frame goes: `<lightsDir>/<night>/<filter>/<file name>`. `lightsDir` is a folder,
 * or a function giving the lights folder of a rig (`file.rig`, null with one rig).
 */
function subframeLocalPath(lightsDir, file) {
   var base = typeof lightsDir === "function" ? lightsDir(file.rig || null) : lightsDir;
   return base + "/" + safePathPart(file.night) + "/" + safePathPart(file.filter || "No filter") + "/" + safePathPart(file.name);
}

/**
 * Splits a sub-frame list into the files to fetch and the ones already on disk at the same size.
 * `sizeOf(path)` returns the local size, or -1 when the file is not there.
 */
function planSubframeFiles(files, lightsDir, sizeOf) {
   var plan = { fetch: [], skip: [], bytes: 0 };
   for (var i = 0; i < files.length; ++i) {
      var target = subframeLocalPath(lightsDir, files[i]);
      if (sizeOf(target) === files[i].size) {
         plan.skip.push({ file: files[i], target: target });
      } else {
         plan.fetch.push({ file: files[i], target: target });
         plan.bytes += files[i].size;
      }
   }
   return plan;
}

// ----------------------------------------------------------------------------
// Linking to the library's own files (nebulis-app/nebulis#190)
// ----------------------------------------------------------------------------

/**
 * Where a library file is on this computer, when the library is also a drive or share it reads: `root` is the
 * library's folder here (H:\astro, /Volumes/astro), typed by the user, and `libPath` the path the server lists,
 * relative to its library. Null when there is no root, or for a file of a linked folder (`@src/...`), which lives
 * outside the library, or for a path that would climb out of the root.
 */
function libraryLocalPath(root, libPath) {
   var base = String(root || "").trim().split("\\").join("/").replace(/\/+$/, "");
   var rel = String(libPath || "").split("\\").join("/").replace(/^\/+/, "");
   if (base.length === 0 || rel.length === 0 || rel.charAt(0) === "@") return null;
   var parts = rel.split("/");
   for (var i = 0; i < parts.length; ++i) {
      if (parts[i] === ".." || parts[i] === "." || parts[i] === "") return null;
   }
   return base + "/" + rel;
}

/**
 * Whether the server would rewrite this light's header when serving it (server/lib/fitsHeaderFix.ts, #160): a plain
 * FITS file whose FILTER is not the plan's filter, or that has no IMAGETYP. Such a light is downloaded, since a link
 * would show WBPP the original header. `head` is the start of the file as text (its header cards); a header that
 * cannot be read counts as needing the fix, so the file is copied. Compressed and XISF files are served as they are.
 */
function lightNeedsHeaderFix(name, head, file) {
   if (!/\.(fits?|fts)$/i.test(String(name || ""))) return false;
   var text = String(head || "");
   if (text.indexOf("SIMPLE  =") !== 0) return true;
   var cards = {};
   var count = 0;
   var ended = false;
   for (var at = 0; at + 80 <= text.length; at += 80) {
      var card = text.substring(at, at + 80);
      var key = card.substring(0, 8).replace(/\s+$/, "");
      if (key === "END") { ended = true; break; }
      if (!(key in cards)) cards[key] = card;
      count++;
   }
   if (!ended) return true;
   var room = (Math.ceil((count + 1) * 80 / 2880) * 2880) / 80 - (count + 1);
   var missing = 0;
   var wanted = String((file && (file.planFilter || file.filter)) || "").trim();
   var writable = wanted.length > 0 && wanted.length <= 60 && /^[\x20-\x7e]*$/.test(wanted);
   if (writable) {
      if ("FILTER" in cards) {
         var m = /^.{8}= *'((?:[^']|'')*)'/.exec(cards.FILTER);
         var value = m ? m[1].split("''").join("'").replace(/\s+$/, "").trim() : null;
         if (value !== wanted) return true;
      } else {
         missing++;
      }
   }
   if (!("IMAGETYP" in cards)) missing++;
   // The server adds a missing card only where the header's last block has room, and serves the file as it is otherwise.
   return missing > 0 && room > 0;
}

/**
 * Moves the lights of `plan.fetch` that this computer already reads, at the size the server lists and with the
 * header WBPP should see, into `plan.link`: they get a link at their usual place instead of a download. `sizeOf`
 * and `headOf` read the original (headOf: its header as text, or null). Returns { linkable, header, notFound }.
 */
function splitLinkable(plan, root, sizeOf, headOf) {
   var keep = [];
   var counts = { linkable: 0, header: 0, notFound: 0 };
   plan.link = plan.link || [];
   for (var i = 0; i < plan.fetch.length; ++i) {
      var item = plan.fetch[i];
      var source = libraryLocalPath(root, item.file.path);
      if (source === null || sizeOf(source) !== item.file.size) {
         counts.notFound++;
         keep.push(item);
         continue;
      }
      if (lightNeedsHeaderFix(item.file.name, headOf(source), item.file)) {
         counts.header++;
         keep.push(item);
         continue;
      }
      item.source = source;
      plan.link.push(item);
      plan.bytes -= item.file.size;
      counts.linkable++;
   }
   plan.fetch = keep;
   return counts;
}

/**
 * The commands that make `target` a link to `source`, to try in order: a symbolic link, then a hard link (no special
 * rights on Windows, but one volume only). PowerShell gets its script encoded, and ln gets the paths as arguments, so
 * nothing in a path is ever run.
 */
function linkCommands(platform, source, target) {
   if (platformKind(platform) === "windows") {
      var win = function(p) { return String(p).split("/").join("\\"); };
      var make = function(kind) {
         var script = "New-Item -ItemType " + kind + " -Path " + powershellQuoted(win(target)) + " -Target " + powershellQuoted(win(source)) + " | Out-Null";
         return { program: "powershell", args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", powershellEncoded(script)] };
      };
      return [make("SymbolicLink"), make("HardLink")];
   }
   return [{ program: "ln", args: ["-s", source, target] }, { program: "ln", args: [source, target] }];
}

/**
 * The nights whose sub-frames are all on disk already, at the same size: nothing left to fetch.
 * A night with no file in the list is not one of them.
 */
function downloadedNights(files, lightsDir, sizeOf) {
   var plan = planSubframeFiles(files, lightsDir, sizeOf);
   var missing = {};
   var seen = {};
   for (var f = 0; f < plan.fetch.length; ++f) missing[plan.fetch[f].file.night] = true;
   var out = [];
   for (var k = 0; k < plan.skip.length; ++k) {
      var night = plan.skip[k].file.night;
      if (missing[night] || seen[night]) continue;
      seen[night] = true;
      out.push(night);
   }
   return out.sort();
}

// ----------------------------------------------------------------------------
// LAN discovery (UDP 47890): PJSR has no UDP socket, so a small program does the
// asking: PowerShell on Windows, Perl on macOS and Linux, Python 3 as a fallback.
// Each prints one line per answer: "<sender address>\t<JSON reply>".
// ----------------------------------------------------------------------------
var NEBULIS_DISCOVERY_PORT = 47890;

var DISCOVERY_PERL =
   'use IO::Socket::INET; use IO::Select; use Socket; use Time::HiRes qw(time); $|=1;' +
   'my $s=IO::Socket::INET->new(Proto=>"udp",Broadcast=>1) or exit 2;' +
   'my $m=q({"service":"nebulis"});' +
   'for my $h (INADDR_BROADCAST, inet_aton("127.0.0.1")) { $s->send($m,0,pack_sockaddr_in(' + NEBULIS_DISCOVERY_PORT + ',$h)); }' +
   'my $sel=IO::Select->new($s); my $end=time+2;' +
   'while ((my $left=$end-time)>0) { last unless $sel->can_read($left); my $b; my $f=$s->recv($b,4096) or next;' +
   ' my ($p,$a)=unpack_sockaddr_in($f); $b=~s/[\r\n]+/ /g; print inet_ntoa($a),"\t",$b,"\n"; }';

var DISCOVERY_PYTHON =
   'import socket,time\n' +
   's=socket.socket(socket.AF_INET,socket.SOCK_DGRAM)\n' +
   's.setsockopt(socket.SOL_SOCKET,socket.SO_BROADCAST,1)\n' +
   'm=b\'{"service":"nebulis"}\'\n' +
   'for h in ("255.255.255.255","127.0.0.1"):\n' +
   '  try: s.sendto(m,(h,' + NEBULIS_DISCOVERY_PORT + '))\n' +
   '  except OSError: pass\n' +
   'end=time.time()+2\n' +
   'while time.time()<end:\n' +
   '  s.settimeout(max(0.05,end-time.time()))\n' +
   '  try: b,a=s.recvfrom(4096)\n' +
   '  except OSError: break\n' +
   '  print(a[0]+"\\t"+b.decode("utf-8","replace").replace("\\n"," "),flush=True)\n';

var DISCOVERY_POWERSHELL =
   '$u=New-Object System.Net.Sockets.UdpClient; $u.EnableBroadcast=$true; $u.Client.ReceiveTimeout=300;' +
   '$m=[Text.Encoding]::UTF8.GetBytes(\'{"service":"nebulis"}\');' +
   'foreach($h in @(\'255.255.255.255\',\'127.0.0.1\')){ try { [void]$u.Send($m,$m.Length,$h,' + NEBULIS_DISCOVERY_PORT + ') } catch {} };' +
   '$end=(Get-Date).AddSeconds(2);' +
   'while((Get-Date) -lt $end){ try { $ep=New-Object System.Net.IPEndPoint([Net.IPAddress]::Any,0); $r=$u.Receive([ref]$ep);' +
   ' Write-Output ($ep.Address.ToString()+"`t"+[Text.Encoding]::UTF8.GetString($r)) } catch {} }';

/** Base64 of a string as UTF-16LE: what PowerShell's -EncodedCommand takes, so no quoting can break the script. */
function powershellEncoded(text) {
   var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
   var bytes = [];
   for (var i = 0; i < text.length; ++i) {
      var c = text.charCodeAt(i);
      bytes.push(c & 0xff, (c >> 8) & 0xff);
   }
   var out = "";
   for (var j = 0; j < bytes.length; j += 3) {
      var n = (bytes[j] << 16) | ((bytes[j + 1] || 0) << 8) | (bytes[j + 2] || 0);
      out += chars.charAt((n >> 18) & 63) + chars.charAt((n >> 12) & 63) +
             (j + 1 < bytes.length ? chars.charAt((n >> 6) & 63) : "=") +
             (j + 2 < bytes.length ? chars.charAt(n & 63) : "=");
   }
   return out;
}

/** The programs to try for a discovery, in order, on `platform` (currentPlatform()). */
function discoveryCommands(platform) {
   if (platform === "MSWindows") {
      return [{ program: "powershell", args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", powershellEncoded(DISCOVERY_POWERSHELL)] }];
   }
   return [
      { program: "perl", args: ["-e", DISCOVERY_PERL] },
      { program: "python3", args: ["-c", DISCOVERY_PYTHON] }
   ];
}

/**
 * The servers in a discovery's output, one per Nebulis instance: { name, url, version }. The
 * address is the one the answer came from (a server in Docker does not know its LAN address);
 * the same server answering on the LAN and on this computer is listed once, by its LAN address.
 */
function parseDiscoveryReplies(text) {
   var byId = {};
   var order = [];
   var lines = String(text || "").split(/\r?\n/);
   for (var i = 0; i < lines.length; ++i) {
      var tab = lines[i].indexOf("\t");
      if (tab <= 0) continue;
      var from = lines[i].substring(0, tab).trim();
      var reply = null;
      try { reply = JSON.parse(lines[i].substring(tab + 1)); } catch (e) { continue; }
      if (!reply || reply.service !== "nebulis" || !/^\d+\.\d+\.\d+\.\d+$/.test(from)) continue;
      var port = parseInt(reply.port, 10);
      if (!(port > 0 && port < 65536)) continue;
      var id = reply.instanceId || (from + ":" + port);
      var server = { name: reply.hostname || from, url: "http://" + from + ":" + port, version: reply.version || "", local: from.indexOf("127.") === 0 };
      if (!byId[id]) {
         byId[id] = server;
         order.push(id);
      } else if (byId[id].local && !server.local) {
         byId[id] = server;
      }
   }
   var out = [];
   for (var k = 0; k < order.length; ++k) {
      var srv = byId[order[k]];
      out.push({ name: srv.name, url: srv.url, version: srv.version });
   }
   return out;
}

/**
 * Asks the network for Nebulis servers: { ran, servers }. `ran` is false when no helper program
 * could run here (then the address is typed by hand, as before). A program that is missing fails
 * at once; one that ran waits about two seconds for answers.
 */
function discoverNebulisServers() {
   if (typeof ExternalProcess === "undefined") return { ran: false, servers: [] };
   var commands = discoveryCommands(currentPlatform());
   for (var i = 0; i < commands.length; ++i) {
      var proc = new ExternalProcess;
      var started = false;
      var t0 = Date.now();
      try {
         started = proc.start(commands[i].program, commands[i].args);
      } catch (e) {
         started = false;
      }
      if (!started) continue;
      while ((proc.isStarting || proc.isRunning) && Date.now() - t0 < 6000) {
         processUIMessages();
         sleepMs(50);
      }
      if (proc.isRunning) {
         try { proc.terminate(); } catch (e2) {}
      }
      var text = "";
      try { text = proc.stdout.utf8ToString(); } catch (e3) { text = ""; }
      var servers = parseDiscoveryReplies(text);
      if (servers.length > 0 || (proc.exitCode === 0 && Date.now() - t0 >= 1500)) {
         return { ran: true, servers: servers };
      }
   }
   return { ran: false, servers: [] };
}

// ----------------------------------------------------------------------------
// NetworkTransfer PJSR Compatibility Helpers
// ----------------------------------------------------------------------------
function configureNetworkTransfer(transfer, url, headers) {
   // 1. In PJSR, setURL *must* be called before setCustomHTTPHeaders because setURL resets headers
   if (typeof transfer.setURL === "function") {
      transfer.setURL(url);
   } else if (typeof transfer.SetURL === "function") {
      transfer.SetURL(url);
   }

   // 2. SSL
   var isHttps = url.indexOf("https://") === 0;
   if (typeof transfer.setSSL === "function") {
      transfer.setSSL(isHttps);
   } else if (typeof transfer.SetSSL === "function") {
      transfer.SetSSL(isHttps);
   }

   // 3. Connection Timeout (seconds)
   if (typeof transfer.setConnectionTimeout === "function") {
      try { transfer.setConnectionTimeout(30); } catch (e) {}
   }

   // 4. Custom HTTP Headers
   // PJSR expects an Array of Strings (an Object reference). If that fails, try string or bypass.
   if (headers && headers.length > 0) {
      var headerArr = Array.isArray(headers) ? headers : [headers];
      try {
         if (typeof transfer.setCustomHTTPHeaders === "function") {
            transfer.setCustomHTTPHeaders(headerArr);
         } else if (typeof transfer.SetCustomHTTPHeaders === "function") {
            transfer.SetCustomHTTPHeaders(headerArr);
         }
      } catch (hErr) {
         try {
            var headerStr = headerArr.join("\n");
            if (typeof transfer.setCustomHTTPHeaders === "function") {
               transfer.setCustomHTTPHeaders(headerStr);
            }
         } catch (e2) {
            console.writeln("[Nebulis] Notice: custom HTTP headers bypassed: " + hErr.message);
         }
      }
   }
}

function executeDownload(transfer) {
   if (typeof transfer.download === "function") return transfer.download();
   if (typeof transfer.Download === "function") return transfer.Download();
   return false;
}

function executePost(transfer, postBody) {
   if (typeof transfer.post === "function") return transfer.post(postBody || "");
   if (typeof transfer.POST === "function") return transfer.POST(postBody || "");
   return false;
}

function getTransferResponseCode(transfer) {
   if (transfer.responseCode !== undefined) return transfer.responseCode;
   if (transfer.ResponseCode !== undefined) return transfer.ResponseCode;
   return 0;
}

function getTransferErrorInfo(transfer) {
   if (transfer.errorInformation !== undefined) return transfer.errorInformation;
   if (transfer.ErrorInformation !== undefined) return transfer.ErrorInformation;
   return "";
}

// ----------------------------------------------------------------------------
// API errors
// ----------------------------------------------------------------------------

/** The message of an API error, which the server sends as `{ code, message }` (older paths: a string). */
function apiErrorMessage(error) {
   if (!error) return "";
   if (typeof error === "string") return error;
   return error.message ? String(error.message) : "";
}

/** The code of an API error (`NOT_FOUND`, `FORBIDDEN`...), or "". */
function apiErrorCode(error) {
   return (error && typeof error === "object" && error.code) ? String(error.code) : "";
}

/**
 * A failed request (`{ ok: false, error, code, statusCode }`) as an Error with `code` and `status`.
 * `JSON.stringify` of it gives `{ code, status, message }`, which is what a script or an agent reads.
 */
function apiFailure(res, fallback) {
   var status = (res && typeof res.statusCode === "number") ? res.statusCode : 0;
   var code = (res && res.code) || apiErrorCode(res && res.error);
   if (!code) code = status === 401 ? "UNAUTHORIZED" : status === 403 ? "FORBIDDEN" : status === 404 ? "NOT_FOUND"
                   : status === 0 ? "NETWORK_ERROR" : "API_ERROR";
   return nebulisError(code, apiErrorMessage(res && res.error) || fallback, status);
}

/** An Error with a `code` (and the HTTP `status`, 0 when there was no answer) that survives `JSON.stringify`. */
function nebulisError(code, message, status) {
   var err = new Error(message);
   err.code = code;
   err.status = status || 0;
   err.toJSON = function() { return { code: this.code, status: this.status, message: this.message }; };
   return err;
}

// ----------------------------------------------------------------------------
// Chunked uploads: helpers
// ----------------------------------------------------------------------------

/** From this size up, project archives (and large pictures filed under the object) go in parts through /uploads. */
var CHUNKED_UPLOAD_MIN_BYTES = 64 * 1024 * 1024;

/** The key of an upload in progress: the same file (path, size, date) to the same object and target. */
function pendingUploadKey(target, objectId, filePath, size) {
   var mtime = "";
   try {
      if (typeof FileInfo !== "undefined") {
         var fi = new FileInfo(filePath);
         if (fi.lastModified) mtime = String(fi.lastModified.getTime ? fi.lastModified.getTime() : fi.lastModified);
      }
   } catch (e) { mtime = ""; }
   return [target, objectId, filePath, size, mtime].join("|");
}

/** The uploads in progress, kept in Settings so a later run (or another script) resumes them. */
function readPendingUploads() {
   try {
      if (typeof Settings === "undefined") return {};
      var raw = Settings.read(SETTINGS_MODULE + "/PendingUploads", DT_String);
      var parsed = raw ? JSON.parse(raw) : {};
      return (parsed && typeof parsed === "object") ? parsed : {};
   } catch (e) {
      return {};
   }
}

function readPendingUploadsExcept(key) {
   var all = readPendingUploads();
   delete all[key];
   return all;
}

function writePendingUploads(pending) {
   try {
      // The server forgets an upload left alone for a day: so does this list, after two.
      var keep = {};
      var limit = Date.now() - 2 * 24 * 3600 * 1000;
      for (var k in pending) {
         var at = Date.parse(pending[k].startedAt || "");
         if (!isFinite(at) || at >= limit) keep[k] = pending[k];
      }
      if (typeof Settings !== "undefined") Settings.write(SETTINGS_MODULE + "/PendingUploads", DT_String, JSON.stringify(keep));
   } catch (e) { /* resuming is a bonus */ }
}

/** Copies `length` bytes of `src` from `offset` into a new file `dest`. */
function copyFileRange(src, offset, length, dest) {
   var f = new File;
   f.openForReading(src);
   try {
      f.position = offset;
      if (f.position !== offset && typeof f.seek === "function") f.seek(offset, 0);
      var bytes = f.read(DT_ByteArray, length);
      var out = new File;
      out.createForWriting(dest);
      out.write(bytes);
      out.close();
   } finally {
      f.close();
   }
}

/**
 * The file's sha256 (64 hex digits) from the system's own tool (shasum on macOS, sha256sum on Linux,
 * certutil on Windows), or "" when none answers: the server then checks the size only.
 */
function fileSha256(filePath) {
   if (typeof ExternalProcess === "undefined") return "";
   var attempts = [["shasum", ["-a", "256", filePath]], ["sha256sum", [filePath]], ["certutil", ["-hashfile", filePath, "SHA256"]]];
   for (var a = 0; a < attempts.length; ++a) {
      try {
         var proc = new ExternalProcess;
         if (!proc.start(attempts[a][0], attempts[a][1])) continue;
         while (proc.isStarting) processUIMessages();
         while (proc.isRunning) {
            processUIMessages();
            sleepMs(100);
         }
         if (proc.exitCode !== 0) continue;
         var text = String(proc.stdout.utf8ToString()).replace(/ /g, "");
         var m = text.match(/\b([0-9a-fA-F]{64})\b/);
         if (m) return m[1].toLowerCase();
      } catch (e) { /* try the next tool */ }
   }
   return "";
}

// ----------------------------------------------------------------------------
// Configuration & Settings Persistence
// ----------------------------------------------------------------------------

/**
 * Manages configuration properties and persistence in PixInsight's application registry.
 *
 * Persists user options across PixInsight restarts using `Settings.read` and
 * `Settings.write` under the `Nebulis/` registry namespace.
 *
 * @constructor
 */
function NebulisSettings() {
   this.serverUrl = "http://localhost:3002";
   this.apiKey = "";
   this.downloadDir = (typeof File !== "undefined" && File.homeDirectory) ? 
                      File.homeDirectory + "/AstroProjects" : "./AstroProjects";
   this.useDedicatedCalibrationsDir = false;
   this.calibrationsDir = (typeof File !== "undefined" && File.homeDirectory) ? 
                          File.homeDirectory + "/AstroProjects/Calibrations" : "./AstroProjects/Calibrations";
   this.lightsSubfolder = "lights";
   this.calibrationsSubfolder = "calibrations";
   this.projectSubfolder = "processing_project";
   this.autoMatchCalibrations = true;
   this.publishHistory = true;   // Publish sends the picture's processing history as its notes
   this.organizeSubfolders = true;
   this.fastDownloadMode = true; // Use ExternalProcess (curl/powershell) if available
   this.parallelDownloads = 2;   // Sub-frames fetched at once with curl (1 to 4)
   this.linkLibraryFiles = false; // Link to the lights this computer reads in the library, instead of copying them (#190)
   this.libraryLocalDir = "";     // The library's folder on this computer, for linkLibraryFiles

   this.getResolvedWorkspaceDir = function(objectName) {
      var cleanName = (objectName || "target").replace(/[^a-zA-Z0-9_\-]/g, "_");
      var base = this.downloadDir.replace(/\/+$/, "");
      return base + "/" + cleanName;
   };

   this.getResolvedLightsDir = function(objectName) {
      return this.getResolvedWorkspaceDir(objectName) + "/" + (this.lightsSubfolder || "lights");
   };

   this.getResolvedCalibrationsDir = function(objectName) {
      if (this.useDedicatedCalibrationsDir && this.calibrationsDir && this.calibrationsDir.trim().length > 0) {
         return this.calibrationsDir.replace(/\/+$/, "");
      }
      return this.getResolvedWorkspaceDir(objectName) + "/" + (this.calibrationsSubfolder || "calibrations");
   };

   this.getResolvedProjectDir = function(objectName) {
      return this.getResolvedWorkspaceDir(objectName) + "/" + (this.projectSubfolder || "processing_project");
   };

   this.load = function() {
      try {
         if (typeof Settings !== "undefined") {
            var url = Settings.read(SETTINGS_MODULE + "/ServerUrl", DT_String);
            if (url) this.serverUrl = url;

            var key = Settings.read(SETTINGS_MODULE + "/ApiKey", DT_String);
            if (key) this.apiKey = key;

            var dir = Settings.read(SETTINGS_MODULE + "/DownloadDir", DT_String);
            if (dir) this.downloadDir = dir;

            var useDed = Settings.read(SETTINGS_MODULE + "/UseDedicatedCalibrationsDir", DT_Boolean);
            if (typeof useDed === "boolean") this.useDedicatedCalibrationsDir = useDed;

            var cDir = Settings.read(SETTINGS_MODULE + "/CalibrationsDir", DT_String);
            if (cDir) this.calibrationsDir = cDir;

            var lSub = Settings.read(SETTINGS_MODULE + "/LightsSubfolder", DT_String);
            if (lSub) this.lightsSubfolder = lSub;

            var cSub = Settings.read(SETTINGS_MODULE + "/CalibrationsSubfolder", DT_String);
            if (cSub) this.calibrationsSubfolder = cSub;

            var pSub = Settings.read(SETTINGS_MODULE + "/ProjectSubfolder", DT_String);
            if (pSub) this.projectSubfolder = pSub;

            var auto = Settings.read(SETTINGS_MODULE + "/AutoMatchCalibrations", DT_Boolean);
            if (typeof auto === "boolean") this.autoMatchCalibrations = auto;

            var hist = Settings.read(SETTINGS_MODULE + "/PublishHistory", DT_Boolean);
            if (typeof hist === "boolean") this.publishHistory = hist;

            var org = Settings.read(SETTINGS_MODULE + "/OrganizeSubfolders", DT_Boolean);
            if (typeof org === "boolean") this.organizeSubfolders = org;

            var fast = Settings.read(SETTINGS_MODULE + "/FastDownloadMode", DT_Boolean);
            if (typeof fast === "boolean") this.fastDownloadMode = fast;

            var parallel = Settings.read(SETTINGS_MODULE + "/ParallelDownloads", DT_Int32);
            if (typeof parallel === "number" && parallel >= 1 && parallel <= 4) this.parallelDownloads = parallel;

            var link = Settings.read(SETTINGS_MODULE + "/LinkLibraryFiles", DT_Boolean);
            if (typeof link === "boolean") this.linkLibraryFiles = link;
            var libDir = Settings.read(SETTINGS_MODULE + "/LibraryLocalDir", DT_String);
            if (typeof libDir === "string") this.libraryLocalDir = libDir;
         }
      } catch (e) {
         console.writeln("[Nebulis] Warning reading settings: " + e.message);
      }
   };

   this.save = function() {
      try {
         if (typeof Settings !== "undefined") {
            Settings.write(SETTINGS_MODULE + "/ServerUrl", DT_String, this.serverUrl);
            Settings.write(SETTINGS_MODULE + "/ApiKey", DT_String, this.apiKey);
            Settings.write(SETTINGS_MODULE + "/DownloadDir", DT_String, this.downloadDir);
            Settings.write(SETTINGS_MODULE + "/UseDedicatedCalibrationsDir", DT_Boolean, this.useDedicatedCalibrationsDir);
            Settings.write(SETTINGS_MODULE + "/CalibrationsDir", DT_String, this.calibrationsDir);
            Settings.write(SETTINGS_MODULE + "/LightsSubfolder", DT_String, this.lightsSubfolder);
            Settings.write(SETTINGS_MODULE + "/CalibrationsSubfolder", DT_String, this.calibrationsSubfolder);
            Settings.write(SETTINGS_MODULE + "/ProjectSubfolder", DT_String, this.projectSubfolder);
            Settings.write(SETTINGS_MODULE + "/AutoMatchCalibrations", DT_Boolean, this.autoMatchCalibrations);
            Settings.write(SETTINGS_MODULE + "/PublishHistory", DT_Boolean, this.publishHistory);
            Settings.write(SETTINGS_MODULE + "/OrganizeSubfolders", DT_Boolean, this.organizeSubfolders);
            Settings.write(SETTINGS_MODULE + "/FastDownloadMode", DT_Boolean, this.fastDownloadMode);
            Settings.write(SETTINGS_MODULE + "/ParallelDownloads", DT_Int32, this.parallelDownloads);
            Settings.write(SETTINGS_MODULE + "/LinkLibraryFiles", DT_Boolean, this.linkLibraryFiles);
            Settings.write(SETTINGS_MODULE + "/LibraryLocalDir", DT_String, this.libraryLocalDir);
         }
      } catch (e) {
         console.writeln("[Nebulis] Warning saving settings: " + e.message);
      }
   };
}

var nebulisConfig = new NebulisSettings();
nebulisConfig.load();

// ----------------------------------------------------------------------------
// Nebulis HTTP API Client
// ----------------------------------------------------------------------------

/**
 * Handles HTTP/REST communication with the Nebulis backend server.
 *
 * Implements synchronous network transfers using PixInsight's native `NetworkTransfer`
 * class with automatic header injection (including `X-API-Key` authentication),
 * JSON response parsing, and high-performance binary file streaming with `ExternalProcess`
 * curl acceleration when available.
 *
 * @param {NebulisSettings} config - Active settings configuration instance.
 * @constructor
 */
function NebulisClient(config) {
   this.config = config;
   /** From this size up, uploads go in parts (see uploadChunked). */
   this.chunkedUploadMinBytes = CHUNKED_UPLOAD_MIN_BYTES;

   this.normalizeBaseUrl = function() {
      return serverBaseUrl(this.config.serverUrl);
   };

   this.getHeaders = function() {
      var headers = new Array();
      headers.push("Accept: application/json");
      if (this.config.apiKey && this.config.apiKey.trim().length > 0) {
         var k = this.config.apiKey.trim();
         headers.push("X-API-Key: " + k);
      }
      return headers;
   };

   /**
    * Writes the authentication headers to a private temp file so curl can read them with
    * `-H @file`. Keeps the API key out of the process list, which `-H "X-API-Key: ..."` would not.
    * Returns the file path, or "" when no credentials are configured.
    */
   this.writeCurlHeaderFile = function() {
      var apiKey = (this.config.apiKey && this.config.apiKey.trim().length > 0) ? this.config.apiKey.trim() : "";
      if (!apiKey) return "";
      var tmpDir = (typeof File !== "undefined" && File.systemTempDirectory) ? File.systemTempDirectory : "/tmp";
      var path = tmpDir + "/neb_hdr_" + Date.now() + "_" + Math.floor(Math.random() * 100000) + ".txt";
      var f = new File;
      f.createForWriting(path);
      f.outText("X-API-Key: " + apiKey + "\n");
      f.close();
      return path;
   };

   /**
    * Turns a response body from the Nebulis API into { ok, data | error, statusCode }.
    * The server always answers `{ ok, data }` or `{ ok: false, error: { code, message } }`.
    * `httpStatus`, when known, is the response's HTTP status.
    */
   this.parseApiText = function(rawText, httpStatus) {
      var parsed = null;
      try {
         parsed = JSON.parse(rawText);
      } catch (parseErr) {
         if (/^\s*</.test(rawText)) {
            return { ok: false, error: "This address answers with a web page, not the Nebulis API. In Settings, enter only " +
                                      "the server's address, like http://192.168.1.10:3002 (not the /plugins/pixinsight/ URL).",
                     code: "NOT_NEBULIS", statusCode: httpStatus || 0 };
         }
         return { ok: false, error: "Unexpected response from server (not JSON): " + rawText.substring(0, 120),
                  code: "BAD_RESPONSE", statusCode: httpStatus || 0 };
      }
      if (parsed && parsed.ok === true) {
         return { ok: true, data: parsed.data, statusCode: httpStatus || 200 };
      }
      var code = (parsed && parsed.error && parsed.error.code) ? parsed.error.code : "";
      var msg = (parsed && parsed.error && parsed.error.message) ? parsed.error.message : "API error";
      var isAuth = (code === "UNAUTHORIZED" || code === "AUTH_REQUIRED" || code === "NO_TOKEN" || code === "INVALID_TOKEN");
      return { ok: false, error: msg, code: code, statusCode: httpStatus || (isAuth ? 401 : 400) };
   };

   /**
    * Executes an HTTP request via system curl using ExternalProcess when available.
    * Guarantees custom headers (such as X-API-Key and Authorization) pass cleanly.
    */
   this.requestViaCurl = function(method, endpoint, body) {
      if (typeof ExternalProcess === "undefined") return null;
      try {
         var fullUrl = this.normalizeBaseUrl() + endpoint;
         var tmpDir = (typeof File !== "undefined" && File.systemTempDirectory) ? File.systemTempDirectory : "/tmp";
         var tmpFile = tmpDir + "/neb_api_" + Date.now() + "_" + Math.floor(Math.random() * 100000) + ".json";

         var headerFile = this.writeCurlHeaderFile();
         // -w prints the HTTP status on stdout, so an error carries it (401, 403, 404...).
         var curlArgs = ["-s", "-L", fullUrl, "-o", tmpFile, "-w", "%{http_code}"];
         curlArgs.push("-H", "Accept: application/json");
         if (headerFile) curlArgs.push("-H", "@" + headerFile);

         var verb = method.toUpperCase();
         if (verb !== "GET" && verb !== "POST") curlArgs.push("-X", verb);
         if ((verb === "POST" || verb === "PUT") && body) {
            curlArgs.push("-H", "Content-Type: application/json");
            var bodyStr = typeof body === "string" ? body : JSON.stringify(body);
            curlArgs.push("-d", bodyStr);
         }

         var proc = new ExternalProcess;
         if (proc.start("curl", curlArgs)) {
            while (proc.isStarting) {
               processUIMessages();
            }
            while (proc.isRunning) {
               processUIMessages();
               sleepMs(10);
            }
            if (headerFile && File.exists(headerFile)) File.remove(headerFile);
            if (File.exists(tmpFile)) {
               var f = new File;
               f.openForReading(tmpFile);
               var rawText = "";
               if (f.size > 0) {
                  var rawBytes = f.read(DT_ByteArray, f.size);
                  if (typeof rawBytes.utf8ToString === "function") {
                     rawText = rawBytes.utf8ToString();
                  } else {
                     rawText = rawBytes.toString();
                  }
               }
               f.close();
               File.remove(tmpFile);

               if (headerFile && File.exists(headerFile)) File.remove(headerFile);
               var httpCode = 0;
               try { httpCode = parseInt(String(proc.stdout.utf8ToString()).trim(), 10) || 0; } catch (eCode) { httpCode = 0; }
               if (rawText.length > 0) return this.parseApiText(rawText, httpCode);
            }
         }
      } catch (err) {
         // curl execution failed, fall back to native NetworkTransfer
      }
      return null;
   };

   /**
    * Performs a synchronous HTTP request via curl accelerator or PixInsight NetworkTransfer
    */
   /**
    * Waits before each new try when the server answers 429 (RATE_LIMITED). Nebulis counts per minute, and
    * some routes (the sub-frame list, calibration and ZIP downloads) allow 30 calls a minute, which a
    * script walking the whole library reaches quickly. These waits add up past one minute.
    */
   this.rateLimitWaitsMs = [2000, 5000, 10000, 20000, 30000];

   this.request = function(method, endpoint, body) {
      var res = this.requestOnce(method, endpoint, body);
      for (var i = 0; i < this.rateLimitWaitsMs.length && res && res.statusCode === 429; ++i) {
         var until = Date.now() + this.rateLimitWaitsMs[i];
         while (Date.now() < until) {
            processUIMessages();
            sleepMs(Math.min(250, Math.max(0, until - Date.now())));
         }
         res = this.requestOnce(method, endpoint, body);
      }
      return res;
   };

   this.requestOnce = function(method, endpoint, body) {
      // 1. Try system curl accelerator first (robust multi-platform header support)
      var curlRes = this.requestViaCurl(method, endpoint, body);
      if (curlRes !== null) {
         return curlRes;
      }

      // 2. Native PJSR NetworkTransfer fallback: GET and POST only.
      var fullUrl = this.normalizeBaseUrl() + endpoint;
      if (method.toUpperCase() !== "GET" && method.toUpperCase() !== "POST") {
         return { ok: false, error: "This needs the curl command, which was not found on this system.", statusCode: 0 };
      }
      var headers = this.getHeaders();

      if (typeof NetworkTransfer === "undefined") {
         return { ok: false, error: "PJSR NetworkTransfer class is unavailable in this environment." };
      }

      var transfer = new NetworkTransfer;
      configureNetworkTransfer(transfer, fullUrl, headers);

      var responseData = new ByteArray;
      transfer.onDownloadDataAvailable = function(chunk) {
         if (typeof responseData.add === "function") {
            responseData.add(chunk);
         } else if (typeof responseData.append === "function") {
            responseData.append(chunk);
         }
         return true;
      };

      var success = false;
      var postDataStr = "";

      if (method.toUpperCase() === "POST") {
         headers.push("Content-Type: application/json");
         configureNetworkTransfer(transfer, fullUrl, headers);

         if (body) {
            postDataStr = (typeof body === "string") ? body : JSON.stringify(body);
         }
         success = executePost(transfer, postDataStr);
      } else {
         success = executeDownload(transfer);
      }

      var statusCode = getTransferResponseCode(transfer);
      var responseText = "";
      if (responseData.length > 0) {
         try {
            if (typeof responseData.utf8ToString === "function") {
               responseText = responseData.utf8ToString();
            } else {
               responseText = responseData.toString();
            }
         } catch (e) {
            responseText = "";
         }
      }

      if (typeof transfer.closeConnection === "function") {
         try { transfer.closeConnection(); } catch (e) {}
      }

      if (!success && statusCode === 0) {
         return {
            ok: false,
            error: "Failed to connect to Nebulis server at " + fullUrl + " (" + getTransferErrorInfo(transfer) + ")",
            statusCode: 0
         };
      }

      var parsedJson = null;
      try {
         parsedJson = JSON.parse(responseText);
      } catch (parseErr) {
         // Non-JSON response
      }

      if (statusCode === 401) {
         var errMsg = (parsedJson && parsedJson.error && parsedJson.error.message) ?
                      parsedJson.error.message : "Authentication required";
         return {
            ok: false,
            error: errMsg + ". Please sign in or configure your API Key in Settings & Connection.",
            statusCode: 401
         };
      }

      var parsedJson = null;
      try {
         parsedJson = JSON.parse(responseText);
      } catch (parseErr) {
         // Non-JSON response
      }

      if (statusCode >= 200 && statusCode < 300) {
         if (parsedJson && typeof parsedJson.ok === "boolean") {
            if (parsedJson.ok) {
               return { ok: true, data: parsedJson.data !== undefined ? parsedJson.data : parsedJson };
            } else {
               return { ok: false, error: apiErrorMessage(parsedJson.error) || ("API error (code " + statusCode + ")"),
                        code: apiErrorCode(parsedJson.error), statusCode: statusCode };
            }
         }
         return { ok: true, data: parsedJson || responseText, raw: responseText };
      }

      var errMsg = (parsedJson && (apiErrorMessage(parsedJson.error) || parsedJson.message)) ||
                   ("HTTP error " + statusCode + " from " + fullUrl);
      return { ok: false, error: errMsg, code: parsedJson ? apiErrorCode(parsedJson.error) : "", statusCode: statusCode };
   };

   this.testConnection = function() {
      // /meta/version needs a valid credential and is cheap, unlike listing the whole library.
      var res = this.request("GET", "/api/v1/meta/version");
      if (res.ok) {
         var v = (res.data && res.data.version) ? " (Nebulis " + res.data.version + ")" : "";
         return { ok: true, message: "Connected successfully to Nebulis" + v + ".", statusCode: 200 };
      }
      return { ok: false, message: res.error || "Connection failed", statusCode: res.statusCode !== undefined ? res.statusCode : 0 };
   };

   // Response shapes are pinned by tests/backend/pixinsightContract.test.ts. Change a shape there
   // and here together.
   this.fetchObjects = function() {
      var res = this.request("GET", "/api/v1/library/objects");
      if (!res.ok) throw apiFailure(res, "Failed to fetch objects");
      return Array.isArray(res.data) ? res.data : [];
   };

   this.fetchSessions = function(objectId) {
      var res = this.request("GET", "/api/v1/library/objects/" + encodeURIComponent(objectId) + "/sessions");
      if (!res.ok) throw apiFailure(res, "Failed to fetch sessions");
      return Array.isArray(res.data) ? res.data : [];
   };

   this.fetchFiles = function(objectId) {
      var res = this.request("GET", "/api/v1/library/objects/" + encodeURIComponent(objectId) + "/files");
      if (!res.ok) return [];
      return res.data || [];
   };

   this.fetchCalibrations = function() {
      var res = this.request("GET", "/api/v1/library/calibrations");
      if (!res.ok || !res.data) return [];
      var groups = Array.isArray(res.data.groups) ? res.data.groups : [];
      var flatList = [];

      for (var i = 0; i < groups.length; ++i) {
         var grp = groups[i];
         var groupType = grp.type || grp.frameType || "calibration";
         var scope = grp.scope || null;
         var scopeLabel = grp.scopeLabel || (scope ? "Scope " + scope.slice(0, 8) : "Default Rig");
         var folderName = grp.folderName || "";

         if (grp.settingsGroups && Array.isArray(grp.settingsGroups) && grp.settingsGroups.length > 0) {
            for (var s = 0; s < grp.settingsGroups.length; ++s) {
               var sg = grp.settingsGroups[s];
               var type = calibrationSetType(groupType, sg.frameType);
               var typeLabel = type === groupType && grp.typeLabel ? grp.typeLabel : calibrationTypeLabel(type);
               // Null for a set whose files name no exposure (bias, a DWARF's flats): shown as "-", never "nulls".
               var exp = (sg.exposureSec !== undefined) ? sg.exposureSec : (sg.exposure !== undefined ? sg.exposure : null);
               var gain = (sg.gain !== undefined) ? sg.gain : null;
               var bin = sg.binning ? String(sg.binning) : "1";
               var temp = (sg.sensorTempC !== undefined) ? sg.sensorTempC : null;
               var files = sg.files || [];
               var setFilters = calibrationSetFilters(files);
               var totalBytes = sg.bytes || 0;
               if (!totalBytes && files.length > 0) {
                  for (var fi = 0; fi < files.length; ++fi) totalBytes += (files[fi].size || 0);
               }

               var attachments = sg.attachments || [];
               var linkedStr = "—";
               if (attachments.length > 0) {
                  var links = [];
                  for (var a = 0; a < attachments.length; ++a) {
                     var att = attachments[a];
                     var nameStr = att.objectName || att.objectId || "Target";
                     if (att.date) nameStr += " (" + att.date + ")";
                     links.push(nameStr);
                  }
                  linkedStr = links.join(", ");
               }

               var entry = {
                  frameType: type,
                  typeLabel: typeLabel,
                  scope: scope,
                  scopeLabel: scopeLabel,
                  folderName: folderName,
                  key: sg.key,
                  groupKey: (scope || "all") + "::" + folderName + "::" + sg.key,
                  name: typeLabel + " (" + scopeLabel + " - " + (exp !== null ? exp + "s, " : "") + "bin " + bin + ", gain " + (gain !== null ? gain : "any") + (temp !== null ? (", " + temp + "°C") : "") + ")",
                  exposure: exp,
                  exposureSec: exp,
                  gain: gain,
                  binning: bin,
                  sensorTempC: temp,
                  filter: setFilters.join(", "),
                  filters: setFilters,
                  fileCount: sg.fileCount || files.length,
                  bytes: totalBytes,
                  files: files,
                  camera: scopeLabel,
                  linkedObject: linkedStr,
                  attachments: attachments,
                  isExpired: sg.isExpired || false
               };
               var rows = calibrationSetRows(entry, sg.shares);
               for (var rw = 0; rw < rows.length; ++rw) flatList.push(rows[rw]);
            }
         }
      }
      return flatList;
   };

   this.fetchObjectCalibrations = function(objectId) {
      var res = this.request("GET", "/api/v1/library/calibrations/attachments?objectId=" + encodeURIComponent(objectId));
      if (!res.ok || !res.data) return [];
      return Array.isArray(res.data.attachments) ? res.data.attachments : [];
   };

   /**
    * A signed link to a set's zip. With `share` ({ filter, cameraAngleDeg }, as the stacking plan gives them), only
    * that filter's and angle's files: the plan splits a set of flats shot through several filters.
    */
   this.requestCalibrationDownloadLink = function(scope, folderName, key, share, fits) {
      var body = {
         scope: (scope !== undefined && scope !== null) ? String(scope) : null,
         folderName: String(folderName || ""),
         key: String(key || "")
      };
      if (share) body.share = { filter: share.filter === undefined ? null : share.filter,
                                cameraAngleDeg: share.cameraAngleDeg === undefined ? null : share.cameraAngleDeg };
      // The copies' IMAGETYP, and a flat's FILTER, under the names Nebulis uses, so WBPP sorts and matches them.
      if (fits) body.fits = { frameType: fits.frameType || null, filter: fits.filter || null };
      var res = this.request("POST", "/api/v1/library/calibrations/download/link", body);
      if (!res.ok) throw new Error(res.error || "Failed to request calibration bundle");
      return res.data; // { url: "/api/v1/library/calibrations/download/...", filename: "...", expiresInMs: ... }
   };

   /** Project archives stored for an object (the same list the web app shows on the object page). */
   this.fetchProjectArchives = function(objectId) {
      var res = this.request("GET", "/api/v1/library/objects/" + encodeURIComponent(objectId) + "/project-archives");
      if (!res.ok) throw new Error(res.error || "Failed to list project files");
      return Array.isArray(res.data) ? res.data : [];
   };

   /**
    * Uploads a local file (.zip project bundle, .xpsm process icons, .pxiproject) as a project
    * archive. From CHUNKED_UPLOAD_MIN_BYTES up it goes in parts through /uploads, which resume
    * after a cut (see uploadChunked); smaller files, and servers without /uploads, take one multipart
    * POST streamed by curl. Requires an admin key (same rule as the web upload).
    * `options`: { title, notes, software, hooks } (hooks as uploadChunked's).
    */
   this.uploadProjectArchive = function(objectId, filePath, title, options) {
      var opts = options || {};
      var fields = { software: opts.software || "PixInsight", title: title || "", notes: opts.notes || "" };
      if (getFileSize(filePath) >= this.chunkedUploadMinBytes) {
         var chunked = this.uploadChunked("project-archive", objectId, filePath, fields, opts.hooks);
         if (chunked !== null) return chunked;
      }
      return this.uploadWhole("/api/v1/library/objects/" + encodeURIComponent(objectId) + "/project-archives",
                              "archive", filePath, fields, opts.hooks);
   };

   /** `uploadFile` in one request, counted in `hooks.progress` as one file, as the parts of a chunked upload are. */
   this.uploadWhole = function(endpoint, fieldName, filePath, fields, hooks) {
      var progress = (hooks && hooks.progress) || null;
      var size = getFileSize(filePath);
      if (progress) progress.add(1, 0, size);
      var record = this.uploadFile(endpoint, fieldName, filePath, fields);
      if (progress) progress.fileDone(size);
      return record;
   };

   /**
    * Uploads `filePath` in parts: POST /uploads, one PUT per missing chunk (copied to a temporary
    * file, so the archive itself is never read whole), then POST /uploads/:id/complete with the
    * file's sha256. The upload id is kept in Settings by file path, size and date: a cut or stopped
    * upload of the same file asks the server what it has and sends only the rest. A chunk that
    * fails is sent again up to three times. Returns the stored record (with `stopped: true` and
    * nothing stored when `hooks.isCancelled` stopped it), or null when the server has no /uploads.
    * `hooks`: { log, progress (DownloadProgress), isCancelled }.
    */
   this.uploadChunked = function(target, objectId, filePath, fields, hooks) {
      var h = hooks || {};
      var log = h.log || function() {};
      var progress = h.progress || new DownloadProgress(null);
      var cancelled = function() {
         try { return !!(h.isCancelled && h.isCancelled()); } catch (e) { return false; }
      };
      var size = getFileSize(filePath);
      var name = fileBaseName(filePath);
      var key = pendingUploadKey(target, objectId, filePath, size);
      var pending = readPendingUploads();
      var uploadId = pending[key] ? pending[key].uploadId : null;
      var status = null;
      if (uploadId) {
         var st = this.request("GET", "/api/v1/uploads/" + encodeURIComponent(uploadId));
         if (st.ok && st.data && st.data.status !== "completed") {
            status = st.data;
            log("Resuming the upload of " + name + ": " + formatBytes(status.receivedBytes || 0) + " already on the server.");
         } else {
            uploadId = null;
         }
      }
      if (!uploadId) {
         log("Checking " + name + " (sha256)...");
         var sha = fileSha256(filePath);
         var body = { target: target, objectId: String(objectId), filename: name, size: size };
         if (sha) body.sha256 = sha;
         for (var f in fields) if (fields[f]) body[f] = String(fields[f]);
         var started = this.request("POST", "/api/v1/uploads", body);
         if (!started.ok) {
            // An older server: no chunked uploads, the caller sends one POST instead.
            if (started.statusCode === 404 || started.statusCode === 405) return null;
            throw apiFailure(started, "The server refused the upload");
         }
         uploadId = started.data.uploadId;
         pending[key] = { uploadId: uploadId, startedAt: new Date().toISOString() };
         writePendingUploads(pending);
         var all = [];
         for (var c = 0; c < started.data.chunkCount; ++c) all.push(c);
         status = { missing: all, chunkSize: started.data.chunkSize, chunkCount: started.data.chunkCount, receivedBytes: 0 };
      }

      var chunkSize = status.chunkSize;
      var sent = status.receivedBytes || 0;
      // What the server has already counts from the first view on: a resumed upload does not start from zero.
      progress.partial(sent);
      progress.add(1, 0, size);
      var stop = function() {
         log("Upload stopped: " + formatBytes(sent) + " of " + formatBytes(size) + " on the server. Upload the same file again to send the rest.");
         // A stop is not a failure: the parts sent stay on the server, and the progress says so.
         progress.partial(sent);
         return { stopped: true, uploadId: uploadId, sentBytes: sent, size: size };
      };
      var tmpDir = (typeof File !== "undefined" && File.systemTempDirectory) ? File.systemTempDirectory : "/tmp";
      var chunkFile = tmpDir + "/neb_chunk_" + Date.now() + "_" + Math.floor(Math.random() * 100000) + ".bin";
      try {
         for (var round = 0; round < 3 && status.missing.length > 0; ++round) {
            for (var m = 0; m < status.missing.length; ++m) {
               if (cancelled()) return stop();
               var index = status.missing[m];
               var start = index * chunkSize;
               var length = Math.min(chunkSize, size - start);
               copyFileRange(filePath, start, length, chunkFile);
               var lastError = null;
               for (var attempt = 0; attempt < 3; ++attempt) {
                  var put = this.sendChunk(uploadId, index, chunkFile, start, length, size, cancelled);
                  if (put.ok) { lastError = null; break; }
                  lastError = put;
                  if (put.cancelled) break;
                  log("Part " + (index + 1) + "/" + status.chunkCount + " failed (" + (put.error || "no answer") + "), sending it again...");
                  sleepMs(1000 * (attempt + 1));
               }
               if (lastError && lastError.cancelled) return stop();
               if (lastError) throw apiFailure(lastError, "A part of the upload failed");
               sent += length;
               progress.partial(sent);
            }
            var now = this.request("GET", "/api/v1/uploads/" + encodeURIComponent(uploadId));
            if (!now.ok) throw apiFailure(now, "The server lost the upload");
            status = now.data;
            sent = status.receivedBytes || sent;
         }
      } finally {
         if (File.exists(chunkFile)) File.remove(chunkFile);
      }
      if (status.missing.length > 0) {
         throw nebulisError("UPLOAD_INCOMPLETE", status.missing.length + " part(s) did not reach the server. Upload the same file again to send them.", 0);
      }
      log("Every part is on the server: checking and storing " + name + "...");
      var done = this.request("POST", "/api/v1/uploads/" + encodeURIComponent(uploadId) + "/complete", {});
      if (!done.ok) throw apiFailure(done, "The server could not store the upload");
      writePendingUploads(readPendingUploadsExcept(key));
      progress.fileDone(size);
      var record = done.data;
      if (record && typeof record === "object") record.chunked = true;
      return record;
   };

   /** PUT of one chunk, read from `chunkFile`. Returns the parsed answer; `cancelled` when stopped midway. */
   this.sendChunk = function(uploadId, index, chunkFile, start, length, size, cancelled) {
      if (typeof ExternalProcess === "undefined") {
         return { ok: false, error: "Uploading needs the curl command, which was not found on this system.", statusCode: 0 };
      }
      var tmpDir = (typeof File !== "undefined" && File.systemTempDirectory) ? File.systemTempDirectory : "/tmp";
      var outFile = tmpDir + "/neb_put_" + Date.now() + "_" + Math.floor(Math.random() * 100000) + ".json";
      var headerFile = this.writeCurlHeaderFile();
      var args = ["-s", "-S", "-X", "PUT", this.normalizeBaseUrl() + "/api/v1/uploads/" + encodeURIComponent(uploadId) + "/chunks/" + index,
                  "-o", outFile, "-w", "%{http_code}", "-T", chunkFile,
                  "-H", "Content-Type: application/octet-stream", "-H", "Expect:",
                  "-H", "Content-Range: bytes " + start + "-" + (start + length - 1) + "/" + size];
      if (headerFile) args.push("-H", "@" + headerFile);
      var proc = new ExternalProcess;
      var stopped = false;
      try {
         if (!proc.start("curl", args)) return { ok: false, error: "Could not start curl.", statusCode: 0 };
         while (proc.isStarting) processUIMessages();
         while (proc.isRunning) {
            processUIMessages();
            if (cancelled && cancelled()) {
               stopped = true;
               try { proc.kill(); } catch (e) { /* already gone */ }
               break;
            }
            sleepMs(50);
         }
      } finally {
         if (headerFile && File.exists(headerFile)) File.remove(headerFile);
      }
      var text = readTextFileUtf8(outFile) || "";
      if (File.exists(outFile)) File.remove(outFile);
      if (stopped) return { ok: false, cancelled: true, error: "stopped", statusCode: 0 };
      var httpCode = 0;
      try { httpCode = parseInt(String(proc.stdout.utf8ToString()).trim(), 10) || 0; } catch (e) { httpCode = 0; }
      if (text.length === 0) return { ok: false, error: "no answer (curl exit code " + proc.exitCode + ")", statusCode: httpCode };
      return this.parseApiText(text, httpCode);
   };

   /**
    * Posts one file as multipart (`field`), with plain text `fields` sent as they are (never read
    * as a file name, whatever they start with). Returns the API data, or throws with its message.
    */
   this.uploadFile = function(endpoint, field, filePath, fields) {
      if (typeof ExternalProcess === "undefined") {
         throw new Error("Uploading needs the curl command, which was not found on this system.");
      }
      var tmpDir = (typeof File !== "undefined" && File.systemTempDirectory) ? File.systemTempDirectory : "/tmp";
      var outFile = tmpDir + "/neb_up_" + Date.now() + "_" + Math.floor(Math.random() * 100000) + ".json";
      var headerFile = this.writeCurlHeaderFile();
      var quoted = String(filePath).replace(/\\/g, "/").replace(/"/g, "");
      var args = ["-s", "-S", "-X", "POST", this.normalizeBaseUrl() + endpoint, "-o", outFile,
                  "-F", field + "=@\"" + quoted + "\""];
      for (var key in fields) {
         if (fields[key]) args.push("--form-string", key + "=" + fields[key]);
      }
      if (headerFile) args.push("-H", "@" + headerFile);

      var proc = new ExternalProcess;
      if (!proc.start("curl", args)) throw new Error("Could not start curl.");
      while (proc.isStarting) processUIMessages();
      while (proc.isRunning) {
         processUIMessages();
         sleepMs(100);
      }
      if (headerFile && File.exists(headerFile)) File.remove(headerFile);

      var text = "";
      if (File.exists(outFile)) {
         var f = new File;
         f.openForReading(outFile);
         if (f.size > 0) {
            var bytes = f.read(DT_ByteArray, f.size);
            text = (typeof bytes.utf8ToString === "function") ? bytes.utf8ToString() : bytes.toString();
         }
         f.close();
         File.remove(outFile);
      }
      if (text.length === 0) throw new Error("No response from the Nebulis server (curl exit code " + proc.exitCode + ").");
      var res = this.parseApiText(text);
      if (!res.ok) throw apiFailure(res, "The upload failed");
      return res.data;
   };

   /** Which nights one picture draws on, when there are several (the web app's "combine nights"). Returns the run id. */
   this.createProcessingRun = function(objectId, dates, title, notes) {
      var res = this.request("POST", "/api/v1/library/objects/" + encodeURIComponent(objectId) + "/processing-runs",
                             { dates: dates, title: title || "", notes: notes || "", software: "PixInsight" });
      if (!res.ok) {
         var err = new Error(res.error || "The server could not record the nights");
         err.code = res.code;
         throw err;
      }
      return res.data.id;
   };

   /**
    * A finished picture as a processed image of the object: under the night `date`, or of the
    * object itself when `date` is null. `runId` ties it to several nights.
    */
   this.uploadProcessedImage = function(objectId, date, filePath, title, runId, hooks, notes) {
      // In parts only when filed under the object: /uploads files a picture with no night and no run.
      if (!date && !runId && getFileSize(filePath) >= this.chunkedUploadMinBytes) {
         var start = { title: title || "" };
         if (notes) start.notes = notes;
         var chunked = this.uploadChunked("processed-image", objectId, filePath, start, hooks);
         if (chunked !== null) return chunked;
      }
      var endpoint = date
         ? "/api/v1/library/objects/" + encodeURIComponent(objectId) + "/sessions/" + encodeURIComponent(date) + "/processed-images"
         : "/api/v1/library/objects/" + encodeURIComponent(objectId) + "/processed-images";
      var fields = { title: title || "", runId: runId || "" };
      if (notes) fields.notes = notes;
      return this.uploadWhole(endpoint, "image", filePath, fields, hooks);
   };

   /** Unprocessed, processing or processed, as on the object page. */
   this.setProcessingStatus = function(objectId, status) {
      var res = this.request("PUT", "/api/v1/library/objects/" + encodeURIComponent(objectId) + "/processing-status", { status: status });
      if (!res.ok) {
         var err = new Error(res.error || "The server could not change the status");
         err.code = res.code;
         throw err;
      }
      return res.data;
   };

   /** The body both sub-frame downloads send: the nights, and the filters and kept frames when chosen. */
   this.subframesBody = function(pick, forList) {
      var body = { dates: pick.dates, includeVariants: true };
      if (pick.filters && pick.filters.length > 0) body.filters = pick.filters;
      if (pick.keptOnly) body.keptOnly = true;
      // The file list only: each file's rig folder when the object was shot through several rigs.
      if (forList) body.byRig = true;
      return body;
   };

   /** The server's stacking plan for these nights: light groups, each with its matched calibration sets. */
   this.fetchStackingPlan = function(objectId, dates, includeNotKept, precalibrated) {
      var body = { dates: dates, includeNotKept: !!includeNotKept };
      if (precalibrated) body.precalibrated = true;
      var res = this.request("POST", "/api/v1/library/objects/" + encodeURIComponent(objectId) + "/stacking-export/plan", body);
      if (!res.ok) throw apiFailure(res, "The server could not match calibration frames");
      return res.data;
   };

   /** Who the API key acts as ({ username, displayName, role }), or null when the server cannot say (a legacy key, an older server). */
   this.fetchKeyOwner = function() {
      var res = this.request("GET", "/api/v1/auth/me");
      if (!res.ok || !res.data) return null;
      return { username: res.data.username || null, displayName: res.data.displayName || null, role: res.data.role || null };
   };

   /**
    * The raw sub-frames of `pick` ({ dates, filters, keptOnly }) as a list of
    * { path, name, night, filter, size, rig? }, to fetch one at a time with `downloadLibraryFile`.
    * `rig` is the file's rig folder (e.g. RIG_Askar-91F), only when the object has several rigs.
    */
   this.listSubframes = function(objectId, pick) {
      var res = this.request("POST", "/api/v1/library/download/objects/" + encodeURIComponent(objectId) + "/subframes/list",
                             this.subframesBody(pick, true));
      if (!res.ok) throw apiFailure(res, "The server could not list the sub-frames");
      // Files Nebulis still lists but no longer finds on disk (a linked folder not rescanned since they went).
      this.lastMissing = Array.isArray(res.data.missing) ? res.data.missing : [];
      return Array.isArray(res.data.files) ? res.data.files : [];
   };

   /** One night's Frame Analysis report, as GET …/sessions/:date/frame-analysis returns it. */
   this.fetchFrameAnalysis = function(objectId, date) {
      var res = this.request("GET", "/api/v1/library/objects/" + encodeURIComponent(objectId) + "/sessions/" +
                             encodeURIComponent(date) + "/frame-analysis");
      if (!res.ok) throw apiFailure(res, "Failed to read the frame analysis of " + date);
      return res.data || {};
   };

   /** Keep / reject decisions ([{ path, keep }], at most 500) in one request: { updated: [path], failures: [{ path, message }] }. */
   this.saveFrameReviews = function(decisions) {
      var res = this.request("POST", "/api/v1/library/frame-analysis/review", { decisions: decisions });
      if (!res.ok) throw apiFailure(res, "Failed to save the reviews");
      var data = res.data || {};
      return { updated: Array.isArray(data.updated) ? data.updated : [], failures: Array.isArray(data.failures) ? data.failures : [] };
   };

   /** `pick.filters` as the stacking plan names them (see planFiltersOf). The names as picked when the list fails. */
   this.planFilters = function(objectId, pick) {
      if (!pick.filters || pick.filters.length === 0) return [];
      try {
         return planFiltersOf(this.listSubframes(objectId, pick), pick.filters);
      } catch (e) {
         return pick.filters.slice();
      }
   };

   /**
    * Fetches one library file to `targetPath`, through `<targetPath>.part` so a cut transfer never
    * leaves a short file under the real name. With curl, a `.part` left by an earlier attempt is
    * resumed (the server answers Range requests). Throws unless the file ends up `expectedSize` long.
    * `onProgress(bytes)`, when given, gets the size of the part file while it grows.
    */
   this.downloadLibraryFile = function(libPath, targetPath, expectedSize, onProgress, fits) {
      var t = this.startLibraryFile(libPath, targetPath, expectedSize, fits);
      if (t === null) {
         // No curl: PixInsight's own transfer, from the start (it cannot resume).
         var partPath = targetPath + ".part";
         this.downloadFileToDisk(libraryFileEndpoint(libPath, fits), partPath, onProgress);
         t = { target: targetPath, part: partPath, expected: expectedSize, proc: null, headerFile: "" };
      } else {
         var polledAt = 0;
         while (this.transferRunning(t)) {
            processUIMessages();
            sleepMs(20);
            if (onProgress && Date.now() - polledAt >= 250) {
               polledAt = Date.now();
               onProgress(File.exists(t.part) ? getFileSize(t.part) : 0);
            }
         }
      }
      this.finishLibraryFile(t);
   };

   /**
    * Starts fetching one library file with curl and returns at once: a transfer to watch with
    * `transferRunning`, then end with `finishLibraryFile` (or `stopLibraryFile`). Several can run
    * side by side, each into its own `.part`. A `.part` already whole is not fetched again.
    * Returns null when curl cannot run (fast download off, or no curl): use `downloadLibraryFile`.
    */
   this.startLibraryFile = function(libPath, targetPath, expectedSize, fits) {
      var partPath = targetPath + ".part";
      var dir = File.extractDrive(targetPath) + File.extractDirectory(targetPath);
      if (!File.directoryExists(dir)) File.createDirectory(dir, true);

      var have = File.exists(partPath) ? getFileSize(partPath) : 0;
      if (have > expectedSize) {
         File.remove(partPath);
         have = 0;
      }
      var t = { target: targetPath, part: partPath, expected: expectedSize, proc: null, headerFile: "" };
      if (have === expectedSize && expectedSize > 0) return t;
      if (!this.config.fastDownloadMode || typeof ExternalProcess === "undefined") return null;

      var endpoint = libraryFileEndpoint(libPath, fits);
      t.headerFile = this.writeCurlHeaderFile();
      var args = ["-s", "-S", "-L", "--fail", this.normalizeBaseUrl() + endpoint, "-o", partPath];
      if (have > 0) args.push("-C", "-");
      if (t.headerFile) args.push("-H", "@" + t.headerFile);
      var proc = new ExternalProcess;
      var started = false;
      try {
         started = proc.start("curl", args);
      } catch (e) {
         started = false;
      }
      if (!started) {
         this.dropHeaderFile(t);
         return null;
      }
      t.proc = proc;
      return t;
   };

   this.transferRunning = function(t) {
      return t.proc !== null && (t.proc.isStarting || t.proc.isRunning);
   };

   this.dropHeaderFile = function(t) {
      if (t.headerFile && File.exists(t.headerFile)) File.remove(t.headerFile);
      t.headerFile = "";
   };

   /** Ends a finished transfer: the file goes under its real name, or this throws (the `.part` stays, to resume). */
   this.finishLibraryFile = function(t) {
      this.dropHeaderFile(t);
      if (t.proc !== null && t.proc.exitCode !== 0) throw new Error("transfer stopped (curl exit code " + t.proc.exitCode + ")");
      var got = File.exists(t.part) ? getFileSize(t.part) : 0;
      if (got !== t.expected) {
         throw new Error("got " + got + " of " + t.expected + " bytes");
      }
      if (File.exists(t.target)) File.remove(t.target);
      File.move(t.part, t.target);
   };

   /** Stops a transfer under way. Its `.part` stays: the next download resumes it. */
   this.stopLibraryFile = function(t) {
      if (this.transferRunning(t)) {
         try { t.proc.terminate(); } catch (e) {}
         var until = Date.now() + 5000;
         while (this.transferRunning(t) && Date.now() < until) {
            processUIMessages();
            sleepMs(20);
         }
      }
      this.dropHeaderFile(t);
   };

   /**
    * Builds a zip of the chosen raw sub-frames on the server, waits for it, and downloads it to
    * `destZip`. Returns the file size. The job/token flow is the same one the web app uses.
    */
   this.downloadSubframes = function(objectId, pick, destZip, onStatus, onBytes) {
      var start = this.request("POST", "/api/v1/library/download/objects/" + encodeURIComponent(objectId) + "/subframes",
                               this.subframesBody(pick));
      if (!start.ok) throw new Error(start.error || "The server could not prepare the sub-frames");
      var jobId = start.data.jobId;
      var token = null;
      while (token === null) {
         var st = this.request("GET", "/api/v1/library/download/status/" + encodeURIComponent(jobId));
         if (!st.ok) throw new Error(st.error || "Lost track of the server download job");
         if (st.data.status === "done") {
            token = st.data.token;
         } else if (st.data.status === "error" || st.data.status === "cancelled") {
            throw new Error(st.data.error || "The server could not build the archive");
         } else {
            if (onStatus) onStatus(st.data.filesDone, st.data.filesTotal);
            processUIMessages();
            sleepMs(1000);
         }
      }
      this.downloadFileToDisk("/api/v1/library/download/tmp/" + encodeURIComponent(token), destZip, onBytes || null);
      return getFileSize(destZip);
   };

   /**
    * Download a binary file directly to local disk
    */
   this.downloadFileToDisk = function(endpointOrUrl, targetPath, onProgress) {
      var fullUrl = endpointOrUrl.indexOf("http") === 0 ? endpointOrUrl : (this.normalizeBaseUrl() + endpointOrUrl);
      var dir = File.extractDrive(targetPath) + File.extractDirectory(targetPath);
      if (!File.directoryExists(dir)) {
         File.createDirectory(dir, true);
      }

      // If fast download mode enabled and curl available via ExternalProcess
      if (this.config.fastDownloadMode && typeof ExternalProcess !== "undefined") {
         try {
            var dlHeaderFile = this.writeCurlHeaderFile();
            var curlArgs = ["-s", "-L", "--fail", fullUrl, "-o", targetPath];
            if (dlHeaderFile) curlArgs.push("-H", "@" + dlHeaderFile);
            var proc = new ExternalProcess;
            if (proc.start("curl", curlArgs)) {
               while (proc.isStarting) {
                  processUIMessages();
               }
               var sizedAt = 0;
               while (proc.isRunning) {
                  processUIMessages();
                  sleepMs(100);
                  if (onProgress && Date.now() - sizedAt >= 250) {
                     sizedAt = Date.now();
                     onProgress(File.exists(targetPath) ? getFileSize(targetPath) : 0);
                  }
               }
               if (dlHeaderFile && File.exists(dlHeaderFile)) File.remove(dlHeaderFile);
               if (proc.exitCode === 0 && File.exists(targetPath)) {
                  return true;
               }
               if (File.exists(targetPath)) File.remove(targetPath);
            }
         } catch (e) {
            // Fall back to PJSR NetworkTransfer
         }
      }

      // Native PJSR NetworkTransfer download
      var transfer = new NetworkTransfer;
      configureNetworkTransfer(transfer, fullUrl, this.getHeaders());

      var outFile = new File;
      outFile.createForWriting(targetPath);

      var totalBytes = 0;
      transfer.onDownloadDataAvailable = function(chunk) {
         if (chunk.length > 0) {
            outFile.write(chunk);
            totalBytes += chunk.length;
            if (onProgress) onProgress(totalBytes);
         }
         return true;
      };

      var ok = executeDownload(transfer);
      outFile.close();

      var statusCode = getTransferResponseCode(transfer);
      if (!ok || statusCode >= 400) {
         if (File.exists(targetPath)) File.remove(targetPath);
         throw new Error("Download failed: " + (getTransferErrorInfo(transfer) || ("HTTP " + statusCode)));
      }
      return true;
   };
}

/**
 * Whether the object selected before a reload of the library can stay selected: only when the library comes from the
 * same server (and key) and still has it. Otherwise the details, nights and a download would point at the old one.
 */
function keepSelection(selected, previousSource, source, objects) {
   if (!selected) return false;
   if (previousSource !== undefined && previousSource !== source) return false;
   var id = selected.id || selected.name;
   for (var i = 0; i < (objects || []).length; ++i) {
      if ((objects[i].id || objects[i].name) === id) return true;
   }
   return false;
}

/** The thumbnail's file in the temp folder, per server: two servers can have an object with the same id. */
function thumbnailCacheName(baseUrl, obj) {
   return "neb_thumb_" + (String(baseUrl || "") + "_" + (obj.id || obj.folderName || "dso")).replace(/[^a-zA-Z0-9_\-]/g, "_") + ".jpg";
}

/** The object's folder under the workspace: the one the download writes to and the details show. */
function objectFolderName(obj) {
   return String(obj.name || obj.id).replace(/[^a-zA-Z0-9_\-]/g, "_");
}

/**
 * The folders a download of `obj` writes to, as the dialog lays them out: the object's folder (`workspace`),
 * and the lights and calibrations folders of a rig (`lights(rig)`, `calibrations(rig)`; rig null with one rig,
 * `<object>/<RIG_…>/lights` with several). `dest`, when given, is the object's folder in place of
 * `<download folder>/<object>`.
 */
function objectFolders(config, obj, dest) {
   var name = objectFolderName(obj);
   var workspace = dest ? String(dest).replace(/[\/\\]+$/, "") : config.getResolvedWorkspaceDir(name);
   var lightsSub = config.lightsSubfolder || "lights";
   var calSub = config.calibrationsSubfolder || "calibrations";
   var shared = !!(config.useDedicatedCalibrationsDir && config.calibrationsDir && config.calibrationsDir.trim().length > 0);
   var singleCal = shared ? config.calibrationsDir.replace(/\/+$/, "") : workspace + "/" + calSub;
   return {
      workspace: workspace,
      lights: function(rig) {
         return rig ? workspace + "/" + safePathPart(rig) + "/" + lightsSub : workspace + "/" + lightsSub;
      },
      calibrations: function(rig) {
         if (!rig) return singleCal;
         return shared ? singleCal + "/" + safePathPart(rig) : workspace + "/" + safePathPart(rig) + "/" + calSub;
      }
   };
}

/**
 * The object `ref` names in a library list: its id, or a name, catalog number, alias or nickname in any
 * spacing ("NGC 6888", "ngc6888", "Crescent"). An exact match wins; otherwise the one object the search
 * finds. Throws NOT_FOUND, or AMBIGUOUS with the candidates' ids in the message.
 */
function resolveObject(objects, ref) {
   if (ref && typeof ref === "object") ref = ref.id || ref.name;
   var text = String(ref === undefined || ref === null ? "" : ref).trim();
   if (!text) throw nebulisError("BAD_ARGUMENT", "No object given.", 0);
   var list = objects || [];
   for (var i = 0; i < list.length; ++i) {
      if (list[i].id === text) return list[i];
   }
   var key = searchKey(text);
   var exact = [];
   for (var j = 0; j < list.length; ++j) {
      var o = list[j];
      var names = [o.id, o.name, o.displayName, o.catalogId, o.folderName].concat(o.aliases || [], o.nicknames || []);
      for (var n = 0; n < names.length; ++n) {
         if (names[n] && searchKey(names[n]) === key) { exact.push(o); break; }
      }
   }
   var found = exact.length > 0 ? exact : list.filter(function(o) { return objectMatchesSearch(o, text); });
   if (found.length === 1) return found[0];
   if (found.length === 0) throw nebulisError("NOT_FOUND", "No object in the library answers \"" + text + "\".", 404);
   var ids = found.slice(0, 10).map(function(o) { return o.id; });
   throw nebulisError("AMBIGUOUS", "\"" + text + "\" names " + found.length + " objects: " + ids.join(", ") +
                      (found.length > ids.length ? ", ..." : "") + ". Give the id.", 0);
}

/** A file's size on disk, or -1 when it is not there. */
function localFileSize(filePath) {
   if (typeof File === "undefined" || !File.exists(filePath)) return -1;
   return getFileSize(filePath);
}

/** The header cards at the start of a FITS file, as text, up to its END card (40 blocks at most); null when unreadable. */
function readFitsHead(filePath) {
   if (typeof File === "undefined") return null;
   var f = new File;
   try {
      f.openForReading(filePath);
      var text = "";
      for (var block = 0; block < 40 && f.position < f.size; ++block) {
         var bytes = f.read(DT_ByteArray, Math.min(2880, f.size - f.position));
         text += (typeof bytes.utf8ToString === "function") ? String(bytes.utf8ToString()) : String(bytes);
         if (headEnds(text)) break;
      }
      return text;
   } catch (e) {
      return null;
   } finally {
      try { f.close(); } catch (e2) {}
   }
}

/** Whether `text` holds a card that is END, on an 80-character boundary. */
function headEnds(text) {
   for (var at = 0; at + 80 <= text.length; at += 80) {
      if (text.substring(at, at + 8) === "END     ") return true;
   }
   return false;
}

/**
 * Puts a link at `target` to the library's own file `source`, never touching `source`: { ok, kind, why }. A file
 * already at `target` (a cut download, an older copy) is removed first; removing a link removes the link only. The
 * link must then read as `size` bytes, or it is removed and the light is downloaded instead.
 */
function linkLibraryFile(source, target, size) {
   var dir = target.substring(0, target.lastIndexOf("/"));
   if (dir && !File.directoryExists(dir)) File.createDirectory(dir, true);
   // A link left from an earlier run whose share is not mounted reads as missing, yet blocks a new link: remove it anyway.
   try { File.remove(target); } catch (e0) { /* nothing there */ }
   var cmds = linkCommands(currentPlatform(), source, target);
   var why = [];
   for (var i = 0; i < cmds.length; ++i) {
      var r = runShortCommand(cmds[i]);
      if (r.ok && localFileSize(target) === size) return { ok: true, kind: i === 0 ? "symbolic" : "hard", why: "" };
      why.push((i === 0 ? "symbolic link: " : "hard link: ") + (r.ok ? "wrong size" : r.why));
      try { if (File.exists(target)) File.remove(target); } catch (e) {}
   }
   return { ok: false, kind: null, why: why.join("; ") };
}

// ----------------------------------------------------------------------------
// Downloads: one run for the dialog's Download button and NebulisAPI.download
// ----------------------------------------------------------------------------

/**
 * The progress of one download run. `begin` starts it; `add` counts what is to fetch;
 * `fileDone`/`setDone`/`failed` count what came; `partial` is the bytes of the transfers under way.
 * `show(view)` gets `view()` at most four times a second, and at once when a count changes.
 * `onBegin` and `onEnd`, when given, run as the run starts and ends (the dialog shows its bar).
 */
function DownloadProgress(show, onBegin, onEnd) {
   this.showFn = show || null;
   this.onBegin = onBegin || null;
   this.onEnd = onEnd || null;
   this.state = null;
}

DownloadProgress.prototype.begin = function() {
   this.state = { filesDone: 0, filesTotal: 0, setsDone: 0, setsTotal: 0, failed: 0, bytesDone: 0, bytesTotal: 0 };
   this.inFlight = 0;
   this.startedAt = Date.now();
   this.shownAt = 0;
   if (this.onBegin) this.onBegin();
   this.show(true);
};

DownloadProgress.prototype.add = function(files, sets, bytes) {
   if (!this.state) return;
   this.state.filesTotal += files;
   this.state.setsTotal += sets;
   this.state.bytesTotal += bytes || 0;
   this.show(true);
};

DownloadProgress.prototype.fileDone = function(bytes) {
   if (!this.state) return;
   this.state.filesDone++;
   this.state.bytesDone += bytes || 0;
   this.inFlight = 0;
   this.show(true);
};

DownloadProgress.prototype.setDone = function(bytes) {
   if (!this.state) return;
   this.state.setsDone++;
   this.state.bytesDone += bytes || 0;
   this.inFlight = 0;
   this.show(true);
};

/** A file or set that failed: counted as failed, its bytes leave what is left to fetch. */
DownloadProgress.prototype.failed = function(bytes) {
   if (!this.state) return;
   this.state.failed++;
   this.state.bytesTotal -= bytes || 0;
   this.inFlight = 0;
   this.show(true);
};

DownloadProgress.prototype.partial = function(bytes) {
   this.inFlight = bytes;
   this.show(false);
};

/**
 * Where the run stands: the counts, `bytesDone` with the transfers under way, `elapsedSec`, `bytesPerSec`
 * and `secondsLeft` (null until a second has passed), and the bar's `fraction` (0..1) and `text`.
 */
DownloadProgress.prototype.view = function() {
   if (!this.state) return null;
   var elapsed = (Date.now() - this.startedAt) / 1000;
   var v = {
      filesDone: this.state.filesDone, filesTotal: this.state.filesTotal,
      setsDone: this.state.setsDone, setsTotal: this.state.setsTotal, failed: this.state.failed,
      bytesDone: this.state.bytesDone + (this.inFlight || 0), bytesTotal: this.state.bytesTotal
   };
   var p = progressText(v, elapsed);
   var speed = (elapsed >= 1 && v.bytesDone > 0) ? v.bytesDone / elapsed : 0;
   v.elapsedSec = Math.round(elapsed);
   v.bytesPerSec = speed > 0 ? Math.round(speed) : null;
   v.secondsLeft = (speed > 0 && v.bytesTotal > v.bytesDone) ? Math.round((v.bytesTotal - v.bytesDone) / speed) : null;
   v.fraction = p.fraction;
   v.text = p.text;
   return v;
};

DownloadProgress.prototype.show = function(now) {
   if (!this.state || !this.showFn) return;
   var t = Date.now();
   if (!now && t - this.shownAt < 250) return;
   this.shownAt = t;
   this.showFn(this.view());
};

DownloadProgress.prototype.end = function() {
   this.state = null;
   if (this.onEnd) this.onEnd();
};

/** Unpacks a zip with the system's own tool (tar on Windows 10+/macOS, unzip elsewhere). */
function unzipInto(zipPath, destDir) {
   if (typeof ExternalProcess === "undefined") return false;
   var attempts = [["tar", ["-xf", zipPath, "-C", destDir]], ["unzip", ["-o", "-q", zipPath, "-d", destDir]]];
   for (var a = 0; a < attempts.length; ++a) {
      try {
         var proc = new ExternalProcess;
         if (!proc.start(attempts[a][0], attempts[a][1])) continue;
         while (proc.isStarting) processUIMessages();
         while (proc.isRunning) {
            processUIMessages();
            sleepMs(100);
         }
         if (proc.exitCode === 0) return true;
      } catch (e) { /* try the next tool */ }
   }
   return false;
}

function ensureDirectory(dir) {
   if (typeof File !== "undefined" && !File.directoryExists(dir)) File.createDirectory(dir, true);
}

/** A text file's content (UTF-8), or null when it is not there or cannot be read. */
function readTextFileUtf8(filePath) {
   try {
      if (typeof File === "undefined" || !File.exists(filePath)) return null;
      if (typeof File.readTextFile === "function") return String(File.readTextFile(filePath));
      var f = new File;
      f.openForReading(filePath);
      var text = "";
      if (f.size > 0) {
         var bytes = f.read(DT_ByteArray, f.size);
         text = (typeof bytes.utf8ToString === "function") ? bytes.utf8ToString() : bytes.toString();
      }
      f.close();
      return text;
   } catch (e) {
      return null;
   }
}

function writeTextFileUtf8(filePath, text) {
   if (typeof File.writeTextFile === "function") {
      File.writeTextFile(filePath, text);
      return;
   }
   var f = new File;
   f.createForWriting(filePath);
   f.outText(text);
   f.close();
}

/**
 * The fetching side of a download: which sub-frames and calibration sets to fetch, and fetching them.
 * `hooks`: `log(text)`, `progress` (a DownloadProgress), `isCancelled()` (checked between files and while
 * transfers run), `parallel` (sub-frames fetched at once with curl, 1 to 4), `packing(done, total)` (the
 * server packing the zip, for `lightsAsZip`). Every method returns plain data, never a message box.
 */
function NebulisDownload(client, hooks) {
   var h = hooks || {};
   this.client = client;
   this.log = h.log || function() {};
   this.progress = h.progress || new DownloadProgress(null);
   this.cancelHook = h.isCancelled || null;
   this.packing = h.packing || null;
   this.parallel = Math.max(1, Math.min(4, Math.floor(h.parallel || 1)));
   // The library's folder on this computer when its lights are linked rather than copied (#190), or null.
   this.linkRoot = h.linkRoot || null;
   this.stopped = false;
}

/** Whether the caller asked to stop. Once true it stays true for this run. */
NebulisDownload.prototype.isCancelled = function() {
   if (this.stopped) return true;
   try {
      if (this.cancelHook && this.cancelHook()) this.stopped = true;
   } catch (e) { /* a broken hook does not stop the run */ }
   return this.stopped;
};

/**
 * Which sub-frames to fetch into `<lights>/<night>/<filter>/` (`lightsDir(rig)`: one lights folder per rig
 * when there are several): a file already there at the same size is skipped, so running it again only
 * fetches what is missing or was cut. Returns { fetch, skip, bytes, rigs, missing }.
 */
NebulisDownload.prototype.planLights = function(objId, pick, lightsDir) {
   var files = this.client.listSubframes(objId, pick);
   var plan = planSubframeFiles(files, lightsDir, localFileSize);
   plan.link = [];
   if (this.linkRoot && plan.fetch.length > 0) {
      var found = splitLinkable(plan, this.linkRoot, localFileSize, readFitsHead);
      this.log("Linking to the library in " + this.linkRoot + ": " + found.linkable + " sub-frame(s) to link" +
               (found.header > 0 ? ", " + found.header + " to download because Nebulis corrects their FILTER or IMAGETYP" : "") +
               (found.notFound > 0 ? ", " + found.notFound + " not found there at their size" : "") + ".");
      if (found.linkable === 0 && found.header === 0) {
         this.log("None of the sub-frames is in " + this.linkRoot + ". Check that this folder is the Nebulis library " +
                  "(the folder holding one folder per object), in Settings.");
      }
   }
   plan.planFilters = planFiltersOf(files, pick.filters);
   plan.rigs = [];
   for (var r = 0; r < files.length; ++r) {
      if (files[r].rig && plan.rigs.indexOf(files[r].rig) < 0) plan.rigs.push(files[r].rig);
   }
   if (plan.rigs.length > 1) {
      this.log("Shot through " + plan.rigs.length + " rigs: one folder each, so WBPP never mixes them (" + plan.rigs.join(", ") + ").");
   }
   this.log(files.length + " sub-frame(s): " + plan.skip.length + " already here, " +
            (plan.link.length > 0 ? plan.link.length + " to link, " : "") + plan.fetch.length +
            " to download (" + formatBytes(plan.bytes) + ").");
   plan.missing = this.client.lastMissing || [];
   if (plan.missing.length > 0) {
      this.log(plan.missing.length + " sub-frame(s) are listed in Nebulis but no longer on its disk, so they are skipped. " +
               "If you moved or deleted them, press Rescan on their folder in Nebulis (Settings > Linked folders).");
   }
   this.progress.add(plan.fetch.length, 0, plan.bytes);
   return plan;
};

/**
 * The files `planLights` chose, up to `parallel` at once with curl (one at a time without it). A stop ends
 * the transfers under way at once: their `.part` files stay, and the next download resumes them.
 * Returns { total, downloaded, skipped, failed: [{ name, night, filter, reason }], notFetched, cut, stopped }.
 */
NebulisDownload.prototype.fetchLights = function(plan) {
   var self = this;
   var client = this.client;
   var slots = this.parallel;
   var total = plan.fetch.length;
   var fetched = 0;
   var failed = [];
   var cut = 0;
   var next = 0;
   var active = [];
   var polledAt = 0;
   var linked = 0;
   var linkFailed = 0;
   var links = plan.link || [];
   for (var l = 0; l < links.length && !this.isCancelled(); ++l) {
      var made = linkLibraryFile(links[l].source, links[l].target, links[l].file.size);
      if (made.ok) {
         linked++;
         continue;
      }
      // Linking failed (Windows refuses symbolic links without Developer Mode, a share refuses hard links): this one
      // is downloaded as usual.
      if (linkFailed === 0) this.log("Could not link " + links[l].file.name + " (" + made.why + "): downloading it instead.");
      linkFailed++;
      plan.fetch.push(links[l]);
      plan.bytes += links[l].file.size;
      this.progress.add(1, 0, links[l].file.size);
      processUIMessages();
   }
   if (links.length > 0) {
      this.log(linked + " sub-frame(s) linked to the library" + (linkFailed > 0 ? ", " + linkFailed + " downloaded because a link could not be made" : "") + ".");
   }
   total = plan.fetch.length;
   if (slots > 1 && total > 1) this.log("Downloading " + slots + " sub-frames at once.");

   var done = function(item) {
      fetched++;
      self.progress.fileDone(item.file.size);
      self.log("[" + item.index + "/" + total + "] " + item.file.night + " / " + (item.file.filter || "No filter") + " / " + item.file.name);
   };
   var fail = function(item, e) {
      failed.push({ name: item.file.name, night: item.file.night, filter: item.file.filter || null, reason: e.message });
      self.progress.failed(item.file.size);
      self.log("[" + item.index + "/" + total + "] " + item.file.name + " failed: " + e.message);
   };
   var showInFlight = function() {
      var bytes = 0;
      for (var k = 0; k < active.length; ++k) bytes += Math.max(0, localFileSize(active[k].part));
      self.progress.partial(bytes);
      polledAt = Date.now();
   };

   while (active.length > 0 || (next < total && !this.isCancelled())) {
      // Fill the free slots.
      while (!this.isCancelled() && active.length < slots && next < total) {
         var item = plan.fetch[next];
         item.index = ++next;
         var t = null;
         try {
            t = client.startLibraryFile(item.file.path, item.target, item.file.size, lightFits(item.file));
         } catch (startErr) {
            fail(item, startErr);
            continue;
         }
         if (t === null) {
            // No curl: this file alone, the old way.
            try {
               client.downloadLibraryFile(item.file.path, item.target, item.file.size, function(bytes) {
                  self.progress.partial(bytes);
               }, lightFits(item.file));
               done(item);
            } catch (e) {
               fail(item, e);
            }
            continue;
         }
         t.item = item;
         active.push(t);
      }
      if (this.isCancelled() && active.length > 0) {
         for (var a = 0; a < active.length; ++a) client.stopLibraryFile(active[a]);
         cut = active.length;
         this.log("Stopped " + cut + " transfer(s) under way: they resume where they stopped next time.");
         active = [];
         break;
      }
      if (active.length === 0) continue;

      processUIMessages();
      sleepMs(20);
      var still = [];
      var ended = false;
      for (var j = 0; j < active.length; ++j) {
         var tr = active[j];
         if (client.transferRunning(tr)) {
            still.push(tr);
            continue;
         }
         ended = true;
         try {
            client.finishLibraryFile(tr);
            done(tr.item);
         } catch (finishErr) {
            fail(tr.item, finishErr);
         }
      }
      active = still;
      if (ended || Date.now() - polledAt >= 250) showInFlight();
   }

   return { total: total, downloaded: fetched, skipped: plan.skip.length, failed: failed,
            notFetched: total - fetched - failed.length, cut: cut, stopped: this.isCancelled(),
            linked: linked, linkFailed: linkFailed };
};

/**
 * The darks, flats, flat-darks and bias the server matched to the lights in `plan` (the stacking plan),
 * for the groups of `pick.filters`. A set already unpacked in `<calibrations>/<type>/<set>/` is not
 * fetched again. `calDirOf(rig)` is the calibrations folder of a rig.
 */
NebulisDownload.prototype.planCalibrations = function(plan, pick, calDirOf) {
   var match = calibrationBundlesFor(plan, pick.filters);
   for (var p = 0; p < match.problems.length; ++p) {
      this.log("Calibration " + match.problems[p].severity + ": " + match.problems[p].text);
   }
   var out = { match: match, fetch: [], here: 0, byRig: false };
   for (var b = 0; b < match.bundles.length; ++b) {
      var cal = match.bundles[b];
      if (cal.rig) out.byRig = true;
      var typeDir = calDirOf(cal.rig) + "/" + (CALIBRATION_FOLDERS[cal.type] || cal.type);
      var setDir = typeDir + "/" + safePathPart(cal.name || cal.key);
      if (typeof File !== "undefined" && File.directoryExists(setDir)) {
         out.here++;
         this.log("Calibration " + cal.type + " " + cal.name + (cal.rig ? " (" + cal.rig + ")" : "") + ": already here.");
         continue;
      }
      out.fetch.push({ cal: cal, typeDir: typeDir, setDir: setDir });
      this.progress.add(0, 1, cal.bytes || 0);
   }
   return out;
};

/**
 * One zip per set, as `planCalibrations` chose them, unpacked into the set's folder. Returns
 * { needed, downloaded, here, failed: [{ type, name, rig, reason }], notFetched, notUnpacked, stopped }.
 */
NebulisDownload.prototype.fetchCalibrations = function(calPlan) {
   var self = this;
   var out = { needed: calPlan.match.groups > 0, downloaded: 0, here: calPlan.here, failed: [], notFetched: 0, notUnpacked: [], stopped: false };
   if (!out.needed) return out;
   for (var b = 0; b < calPlan.fetch.length; ++b) {
      if (this.isCancelled()) break;
      var cal = calPlan.fetch[b].cal;
      var typeDir = calPlan.fetch[b].typeDir;
      var setDir = calPlan.fetch[b].setDir;
      try {
         var link = this.client.requestCalibrationDownloadLink(cal.scope, cal.folderName, cal.key, cal.share,
            { frameType: cal.type, filter: cal.type === "flat" ? cal.groupFilter : null });
         var zipPath = typeDir + "/" + safePathPart(cal.name || cal.key) + ".zip";
         this.log("Calibration " + cal.type + " " + cal.name + (cal.rig ? " for " + cal.rig : "") + " (" + cal.fileCount + " file(s))...");
         ensureDirectory(typeDir);
         this.client.downloadFileToDisk(link.url || link.downloadUrl, zipPath, function(bytes) {
            self.progress.partial(bytes);
         });
         ensureDirectory(setDir);
         if (unzipInto(zipPath, setDir)) {
            File.remove(zipPath);
         } else {
            out.notUnpacked.push(zipPath);
            this.log("Could not unpack " + zipPath + ": unzip it into " + setDir + ".");
         }
         out.downloaded++;
         this.progress.setDone(cal.bytes || 0);
      } catch (e) {
         out.failed.push({ type: cal.type, name: cal.name, rig: cal.rig || null, reason: e.message });
         this.progress.failed(cal.bytes || 0);
         this.log("Calibration " + cal.type + " " + cal.name + " failed: " + e.message);
      }
   }
   out.stopped = this.isCancelled();
   out.notFetched = calPlan.fetch.length - out.downloaded - out.failed.length;
   return out;
};

/** The server zips the frames, the connector downloads and unpacks the zip (the older way, kept for slow links). */
NebulisDownload.prototype.lightsAsZip = function(objId, pick, lightsDir) {
   var self = this;
   var zipDest = lightsDir + "/subframes.zip";
   this.log("Preparing sub-frames from " + pick.dates.length + " session(s) on the server...");
   var zipBytes = this.client.downloadSubframes(objId, pick, zipDest, function(done, total) {
      if (self.packing) self.packing(done, total);
   }, function(bytes) {
      self.progress.partial(bytes);
   });
   this.log("Downloaded " + formatBytes(zipBytes) + ". Unpacking...");
   var unpacked = unzipInto(zipDest, lightsDir);
   if (unpacked) File.remove(zipDest);
   return { asZip: true, bytes: zipBytes, unpacked: unpacked, stopped: false };
};

// ----------------------------------------------------------------------------
// manifest.json: what a download put in the object's folder
// ----------------------------------------------------------------------------

/** Lights, frames left out, calibration frames, bytes and issues of these groups, as the export counts them. */
function manifestTotals(groups, includeNotKept) {
   var t = { lights: 0, excluded: 0, calibrationFrames: 0, bytes: 0, errors: 0, warnings: 0 };
   var seen = {};
   var types = ["dark", "flat", "flatDark", "bias"];
   for (var g = 0; g < groups.length; ++g) {
      var grp = groups[g];
      var frames = grp.frames || 0;
      var lights = includeNotKept ? frames : (grp.kept !== undefined ? grp.kept : frames);
      t.lights += lights;
      t.excluded += frames - lights;
      t.bytes += grp.bytes || 0;
      for (var k = 0; k < types.length; ++k) {
         var cal = grp[types[k]];
         if (!cal) continue;
         var id = types[k] + "|" + calibrationSetId(cal);
         if (seen[id]) continue;
         seen[id] = true;
         t.calibrationFrames += cal.fileCount || 0;
         t.bytes += cal.bytes || 0;
      }
      var issues = Array.isArray(grp.issues) ? grp.issues : [];
      for (var i = 0; i < issues.length; ++i) {
         if (issues[i].severity === "error") t.errors++;
         else if (issues[i].severity === "warning") t.warnings++;
      }
   }
   return t;
}

/**
 * The manifest of one download: the stacking plan (the same JSON as the manifest of Export for stacking),
 * kept to the downloaded filters and, with `rig`, to that rig's groups, plus `objectName` and `download`
 * (connector and server versions, date, nights, filters, kept only).
 */
function downloadManifest(plan, pick, meta, rig) {
   var filters = pick.filters || [];
   var groups = [];
   var all = Array.isArray(plan.groups) ? plan.groups : [];
   for (var g = 0; g < all.length; ++g) {
      if (filters.length > 0 && filters.indexOf(all[g].filter) < 0) continue;
      if (rig && all[g].rig !== rig.id) continue;
      groups.push(all[g]);
   }
   var m = JSON.parse(JSON.stringify(plan));
   delete m.calibration;
   m.groups = JSON.parse(JSON.stringify(groups));
   m.nights = [];
   for (var n = 0; n < groups.length; ++n) {
      if (m.nights.indexOf(groups[n].night) < 0) m.nights.push(groups[n].night);
   }
   m.nights.sort();
   var unmeasured = {};
   for (var night in (plan.unmeasuredByNight || {})) {
      if (m.nights.indexOf(night) >= 0) unmeasured[night] = plan.unmeasuredByNight[night];
   }
   m.unmeasuredByNight = unmeasured;
   if (rig) {
      delete m.rigs;
      m.rig = JSON.parse(JSON.stringify(rig));
   }
   m.objectName = meta.objectName || null;
   m.totals = manifestTotals(m.groups, !!m.includeNotKept);
   m.download = {
      tool: "Nebulis Connector for PixInsight",
      connectorVersion: meta.connectorVersion || null,
      serverVersion: meta.serverVersion || null,
      downloadedAt: meta.downloadedAt || null,
      nights: pick.dates.slice().sort(),
      filters: filters.slice(),
      keptOnly: !!pick.keptOnly
   };
   // Lights linked to the library's own files rather than copied (#190): the folder holds links, not copies.
   if (meta.linkedFiles > 0) m.download.linkedFiles = meta.linkedFiles;
   return m;
}

/**
 * `fresh` folded into the manifest already in the folder (`old`, null when none): the groups of the nights
 * and filters just downloaded are replaced, the others stay, so a later download of a new night adds to it.
 * `download` becomes the latest run, and `downloads` lists every run.
 */
function mergeManifest(old, fresh) {
   if (!old || typeof old !== "object" || old.objectId !== fresh.objectId || !Array.isArray(old.groups)) {
      fresh.downloads = [fresh.download];
      return fresh;
   }
   var nights = fresh.download.nights;
   var filters = fresh.download.filters;
   var covered = function(g) {
      return nights.indexOf(g.night) >= 0 && (filters.length === 0 || filters.indexOf(g.filter) >= 0);
   };
   var out = JSON.parse(JSON.stringify(fresh));
   var kept = [];
   for (var g = 0; g < old.groups.length; ++g) {
      if (!covered(old.groups[g])) kept.push(old.groups[g]);
   }
   out.groups = kept.concat(out.groups);
   out.groups.sort(function(a, b) {
      return a.night < b.night ? -1 : a.night > b.night ? 1 : String(a.filter || "") < String(b.filter || "") ? -1 : 1;
   });
   out.nights = [];
   for (var n = 0; n < out.groups.length; ++n) {
      if (out.nights.indexOf(out.groups[n].night) < 0) out.nights.push(out.groups[n].night);
   }
   out.nights.sort();
   var unmeasured = {};
   var sources = [old.unmeasuredByNight || {}, fresh.unmeasuredByNight || {}];
   for (var s = 0; s < sources.length; ++s) {
      for (var night in sources[s]) {
         if (out.nights.indexOf(night) >= 0) unmeasured[night] = sources[s][night];
      }
   }
   out.unmeasuredByNight = unmeasured;
   if (Array.isArray(old.rigs) && Array.isArray(out.rigs)) {
      for (var r = 0; r < old.rigs.length; ++r) {
         var known = false;
         for (var q = 0; q < out.rigs.length; ++q) if (out.rigs[q].id === old.rigs[r].id) known = true;
         if (!known) out.rigs.push(old.rigs[r]);
      }
   }
   out.totals = manifestTotals(out.groups, !!out.includeNotKept);
   out.downloads = (Array.isArray(old.downloads) ? old.downloads : (old.download ? [old.download] : [])).concat([fresh.download]);
   return out;
}

/**
 * The nights a download put in the object's folder, from the text of its manifest.json: [] when there is
 * none, when it does not read, or when it is another object's.
 */
function manifestNights(text, objectId) {
   if (!text) return [];
   var m;
   try { m = JSON.parse(text); } catch (e) { return []; }
   if (!m || typeof m !== "object" || !Array.isArray(m.nights)) return [];
   if (objectId && m.objectId && m.objectId !== objectId) return [];
   return m.nights.filter(function(n) { return typeof n === "string"; }).sort();
}

/**
 * The ticks of Publish's "Nights it was made from", by date: a night ticked or unticked by hand stays so;
 * the others are the nights downloaded into the object's folder (its manifest.json), or, when none of the
 * object's nights was, the nights ticked in the Library tab (nebulis-app/nebulis#149).
 */
function publishNightTicks(dates, downloaded, libraryTicked, byHand) {
   var hand = byHand || {};
   var fromDisk = (downloaded || []).filter(function(d) { return dates.indexOf(d) >= 0; });
   var base = fromDisk.length > 0 ? fromDisk : (libraryTicked || []);
   var out = {};
   for (var i = 0; i < dates.length; ++i) {
      var d = dates[i];
      out[d] = hand[d] !== undefined ? !!hand[d] : base.indexOf(d) >= 0;
   }
   return out;
}

/**
 * Writes or updates `manifest.json` in the object's folder and, with several rigs, in each rig's folder
 * (as Export for stacking does). Returns the paths written.
 */
function writeDownloadManifests(plan, pick, folders, meta) {
   var targets = [{ dir: folders.workspace, rig: null }];
   var rigs = (Array.isArray(plan.rigs) && plan.rigs.length > 1) ? plan.rigs : [];
   for (var r = 0; r < rigs.length; ++r) {
      targets.push({ dir: folders.workspace + "/" + safePathPart(rigs[r].folder), rig: rigs[r] });
   }
   var written = [];
   for (var t = 0; t < targets.length; ++t) {
      var fresh = downloadManifest(plan, pick, meta, targets[t].rig);
      if (targets[t].rig && fresh.groups.length === 0) continue;
      var file = targets[t].dir + "/manifest.json";
      var old = null;
      var text = readTextFileUtf8(file);
      if (text) {
         try { old = JSON.parse(text); } catch (e) { old = null; }
      }
      ensureDirectory(targets[t].dir);
      writeTextFileUtf8(file, JSON.stringify(mergeManifest(old, fresh), null, 2) + "\n");
      written.push(file);
   }
   return written;
}

/**
 * A whole download of `obj`, as the dialog's Download button and NebulisAPI.download run it: the lights of
 * `pick` ({ dates, filters, keptOnly }) into `<object>/lights/<night>/<filter>/` (one RIG_ folder each with
 * several rigs), the matched calibration into `calibrations/<type>/<set>/`, then manifest.json.
 * `options`: { dest, calibrations (default true), precalibrated, asZip }. `hooks`: as NebulisDownload's.
 * Returns plain data (see NebulisAPI.download); throws only when the lights cannot be listed.
 */
/**
 * The library's folder on this computer when a download links to its lights (#190), or null: `options.link` (true or
 * false) overrides the saved setting, and `options.libraryDir` the saved folder. A zip download never links.
 */
function linkRootOf(config, options) {
   var opts = options || {};
   if (opts.asZip || opts.link === false) return null;
   if (opts.link !== true && !(config && config.linkLibraryFiles)) return null;
   var dir = String(opts.libraryDir || (config && config.libraryLocalDir) || "").trim();
   return dir.length > 0 ? dir : null;
}

function runDownload(client, obj, pick, options, hooks) {
   var opts = options || {};
   var h = hooks || {};
   var config = client.config;
   var dl = new NebulisDownload(client, h);
   dl.linkRoot = linkRootOf(config, opts);
   var objId = obj.id || obj.name;
   var folders = objectFolders(config, obj, opts.dest);
   var lightsDir = folders.lights(null);
   var withCalibration = opts.calibrations !== false;

   dl.log("Starting lights download for " + (obj.name || objId) + ": " + pick.dates.length + " night(s)" +
          (pick.filters.length > 0 ? ", filters " + pick.filters.join(", ") : ", all filters") +
          (pick.keptOnly ? ", kept sub-frames only" : ""));
   dl.log("Object folder: " + folders.workspace);
   ensureDirectory(folders.workspace);
   ensureDirectory(lightsDir);
   ensureDirectory(folders.workspace + "/" + (config.projectSubfolder || "processing_project"));

   // One plan for the calibration and the manifest. Without it the lights still come down.
   var plan = null;
   var planError = null;
   if (withCalibration) dl.log("Matching calibration frames on the server...");
   try {
      plan = client.fetchStackingPlan(objId, pick.dates, !pick.keptOnly, !!opts.precalibrated);
   } catch (e) {
      planError = e;
   }

   // Everything to fetch is counted first, so the progress knows the whole run from the start.
   var lightsPlan = opts.asZip ? null : dl.planLights(objId, pick, folders.lights);
   // The plan names a filter by its canonical name ("Ha"), the files by theirs ("Halpha"): calibration and
   // manifest pick the plan's groups by the plan's names.
   var planPick = { dates: pick.dates, keptOnly: pick.keptOnly,
                    filters: lightsPlan ? lightsPlan.planFilters : (plan ? client.planFilters(objId, pick) : pick.filters) };
   var calPlan = (withCalibration && plan) ? dl.planCalibrations(plan, planPick, folders.calibrations) : null;
   if (withCalibration && planError) dl.log("Calibration frames: " + planError.message);

   var lights = lightsPlan ? dl.fetchLights(lightsPlan) : dl.lightsAsZip(objId, pick, lightsDir);
   var calibration = calPlan ? dl.fetchCalibrations(calPlan) : null;
   var stopped = dl.isCancelled();

   var manifests = [];
   if (plan && !stopped) {
      var meta = { objectName: obj.name || objId, connectorVersion: NEBULIS_VERSION, downloadedAt: new Date().toISOString(),
                   linkedFiles: (lights && lights.linked) || 0 };
      try {
         var v = client.request("GET", "/api/v1/meta/version");
         if (v.ok && v.data) meta.serverVersion = v.data.version || null;
      } catch (e) { /* the manifest does without */ }
      try {
         manifests = writeDownloadManifests(plan, planPick, folders, meta);
         for (var w = 0; w < manifests.length; ++w) dl.log("Manifest: " + manifests[w]);
      } catch (e) {
         dl.log("Could not write manifest.json: " + e.message);
      }
   }

   var rigs = lightsPlan ? lightsPlan.rigs : [];
   var rigFolders = [];
   for (var r = 0; r < rigs.length && rigs.length > 1; ++r) {
      rigFolders.push({ rig: rigs[r], lights: folders.lights(rigs[r]), calibrations: folders.calibrations(rigs[r]) });
   }
   return {
      object: { id: objId, name: obj.name || objId },
      folder: folders.workspace,
      lightsFolder: lightsDir,
      calibrationsFolder: folders.calibrations(null),
      rigs: rigFolders,
      lights: lights,
      missing: lightsPlan ? lightsPlan.missing : [],
      calibration: calibration,
      calibrationError: (withCalibration && planError) ? planError.message : null,
      calibrationByRig: !!(calPlan && calPlan.byRig),
      issues: calPlan ? calPlan.match.problems : [],
      manifests: manifests,
      stopped: stopped
   };
}

// ----------------------------------------------------------------------------
// Size of a download, and room on the disk (jjmartres/nebulis#99)
// ----------------------------------------------------------------------------

/** The nearest folder of `path` that exists (the path itself, or a parent), or "" when none does. */
function existingFolderOf(path) {
   var dir = String(path || "").split("\\").join("/");
   while (dir.length > 0) {
      if (typeof File !== "undefined" && File.directoryExists(dir)) return dir;
      var cut = dir.lastIndexOf("/");
      if (cut < 0) return "";
      var parent = cut === 0 ? "/" : dir.substring(0, cut);
      if (/^[A-Za-z]:$/.test(parent)) parent += "/";
      if (parent === dir) return "";
      dir = parent;
   }
   return "";
}

/** `text` as a PowerShell single-quoted string. PowerShell ends one on the curly quotes (U+2018 to U+201B) as well as on ', so all of them are doubled. */
function powershellQuoted(text) {
   return "'" + String(text).replace(/['\u2018\u2019\u201A\u201B]/g, "$&$&") + "'";
}

/** The program that tells the free room of `dir`'s disk, on `platform` (currentPlatform()). */
function freeSpaceCommand(platform, dir) {
   if (platformKind(platform) === "windows") {
      var script = "$d = (Get-Item -LiteralPath " + powershellQuoted(dir) + ").PSDrive; if ($d) { $d.Name + \"`t\" + $d.Free }";
      return { program: "powershell", args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", powershellEncoded(script)] };
   }
   // -P: one line per disk whatever the name's length; -k: in KB on every Unix.
   return { program: "df", args: ["-Pk", dir] };
}

/** { free (bytes), volume (a mount point or a drive letter) } from the command's output, or null. */
function parseFreeSpace(platform, text) {
   var lines = String(text || "").split(/\r?\n/).filter(function(l) { return l.trim().length > 0; });
   if (platformKind(platform) === "windows") {
      var parts = (lines[lines.length - 1] || "").split("\t");
      var bytes = parseInt(parts[1], 10);
      return parts.length === 2 && bytes >= 0 ? { free: bytes, volume: parts[0].trim() + ":" } : null;
   }
   if (lines.length < 2) return null;
   var cols = lines[lines.length - 1].trim().split(/\s+/);
   var kb = parseInt(cols[3], 10);
   if (cols.length < 6 || !(kb >= 0)) return null;
   return { free: kb * 1024, volume: cols.slice(5).join(" ") };
}

/** The free room of the disk `path` is on, or will be on: { free, volume }, or null when the system does not say. */
function freeDiskSpace(path) {
   if (typeof ExternalProcess === "undefined") return null;
   var dir = existingFolderOf(path);
   if (!dir) return null;
   var platform = currentPlatform();
   var cmd = freeSpaceCommand(platform, dir);
   try {
      var proc = new ExternalProcess;
      if (!proc.start(cmd.program, cmd.args)) return null;
      var t0 = Date.now();
      while ((proc.isStarting || proc.isRunning) && Date.now() - t0 < 10000) {
         processUIMessages();
         sleepMs(20);
      }
      if (proc.isRunning) {
         try { proc.terminate(); } catch (e) {}
         return null;
      }
      if (proc.exitCode !== 0) return null;
      return parseFreeSpace(platform, proc.stdout.utf8ToString());
   } catch (e) {
      return null;
   }
}

/**
 * What a download would bring, without downloading: the same plan as `runDownload`, so the files already
 * on disk and the calibration sets already here are left out as the run leaves them out.
 * Returns { lights: { files, bytes, here }, calibration: { sets, files, bytes, here } | null, calibrationError,
 * files, bytes, disks: [{ volume, folder, bytes, free }], enough (true, false, or null when a disk's room is
 * unknown) }. As one zip, the lights count whole and twice on disk: the zip, then what it unpacks to.
 * `freeSpaceOf(folder)` is for tests; it defaults to asking the system.
 */
function estimateDownload(client, obj, pick, options, freeSpaceOf) {
   var opts = options || {};
   var dl = new NebulisDownload(client, {});
   dl.linkRoot = linkRootOf(client.config, opts);
   var folders = objectFolders(client.config, obj, opts.dest);
   var objId = obj.id || obj.name;
   var withCalibration = opts.calibrations !== false;
   var out = { lights: { files: 0, bytes: 0, here: 0 }, calibration: null, calibrationError: null, files: 0, bytes: 0, disks: [], enough: null,
               nights: (pick.dates || []).length };

   var lightsPlan;
   try {
      lightsPlan = dl.planLights(objId, pick, folders.lights);
   } catch (e) {
      // The server answers 404 NO_FILES, not an empty list, when nothing of the pick matches. Files gone from
      // the disk come under the same code: that one keeps its message, which says to rescan.
      if (e.code !== "NO_FILES" || String(e.message).indexOf("no longer on disk") >= 0) throw e;
      out.noMatch = true;
      out.emptyNights = nightsWithoutSubframes(pick.dates, opts.sessions, { fetch: [], skip: [] });
      return out;
   }
   var lightsRoom;
   if (opts.asZip) {
      var all = lightsPlan.bytes;
      for (var s = 0; s < lightsPlan.skip.length; ++s) all += lightsPlan.skip[s].file.size || 0;
      out.lights = { files: lightsPlan.fetch.length + lightsPlan.skip.length, bytes: all, here: 0 };
      lightsRoom = all * 2;
   } else {
      out.lights = { files: lightsPlan.fetch.length, bytes: lightsPlan.bytes, here: lightsPlan.skip.length };
      if (lightsPlan.link.length > 0) out.lights.linked = lightsPlan.link.length;
      lightsRoom = lightsPlan.bytes;
   }
   out.emptyNights = nightsWithoutSubframes(pick.dates, opts.sessions, lightsPlan);

   var calRoom = 0;
   if (withCalibration) {
      try {
         var plan = client.fetchStackingPlan(objId, pick.dates, !pick.keptOnly, !!opts.precalibrated);
         var planPick = { dates: pick.dates, keptOnly: pick.keptOnly, filters: lightsPlan.planFilters };
         var calPlan = dl.planCalibrations(plan, planPick, folders.calibrations);
         out.calibration = { sets: calPlan.fetch.length, files: 0, bytes: 0, here: calPlan.here };
         for (var c = 0; c < calPlan.fetch.length; ++c) {
            out.calibration.files += calPlan.fetch[c].cal.fileCount || 0;
            out.calibration.bytes += calPlan.fetch[c].cal.bytes || 0;
         }
         // Each set comes as a zip, unpacked next to it, then the zip goes.
         calRoom = out.calibration.bytes * 2;
      } catch (e) {
         out.calibrationError = e.message;
      }
   }
   out.files = out.lights.files + (out.calibration ? out.calibration.files : 0);
   out.bytes = out.lights.bytes + (out.calibration ? out.calibration.bytes : 0);

   // The calibrations can live on another disk (a dedicated folder in Settings): one need per disk.
   var room = freeSpaceOf || freeDiskSpace;
   var needs = [{ folder: folders.workspace, bytes: lightsRoom }];
   if (calRoom > 0) needs.push({ folder: folders.calibrations(null), bytes: calRoom });
   var byVolume = {};
   for (var n = 0; n < needs.length; ++n) {
      if (needs[n].bytes <= 0) continue;
      var space = room(needs[n].folder);
      var key = space ? space.volume : needs[n].folder;
      if (!byVolume[key]) {
         byVolume[key] = { volume: space ? space.volume : null, folder: needs[n].folder, bytes: 0, free: space ? space.free : null };
         out.disks.push(byVolume[key]);
      }
      byVolume[key].bytes += needs[n].bytes;
   }
   out.enough = true;
   for (var d = 0; d < out.disks.length; ++d) {
      if (out.disks[d].free === null) { out.enough = null; continue; }
      if (out.disks[d].bytes > out.disks[d].free) { out.enough = false; break; }
   }
   return out;
}

/**
 * The ticked nights the library has no sub-frame of (a folder linked without them), by the count of `sessions`.
 * The plan alone cannot say: the filters and Kept sub-frames only have narrowed it already.
 */
function nightsWithoutSubframes(dates, sessions, lightsPlan) {
   var counted = {}, has = {};
   var list = sessions || [];
   for (var s = 0; s < list.length; ++s) {
      if (list[s].subFrameCount === 0) counted[list[s].date] = true;
      else has[list[s].date] = true;
   }
   // A file in the plan wins over the count.
   var lists = [lightsPlan.fetch || [], lightsPlan.skip || []];
   for (var l = 0; l < lists.length; ++l) {
      for (var i = 0; i < lists[l].length; ++i) has[lists[l][i].file.night] = true;
   }
   return (dates || []).filter(function(d) { return counted[d] && !has[d]; }).sort();
}

/** What to say of the ticked nights that have no sub-frame in the library, or "". */
function emptyNightsText(nights) {
   if (!nights || nights.length === 0) return "";
   return (nights.length === 1 ? nights[0] + " has" : nights.join(", ") + " have") +
          " no sub-frames in the library: link or import the folder again with sub-frames.";
}

/** The line under the download options: { text, warn }. `warn` when a disk has not enough room. */
function downloadSizeText(est) {
   if (!est) return { text: "", warn: false };
   var empty = emptyNightsText(est.emptyNights);
   var r = downloadSizeLine(est, empty);
   if (empty) r.text += " " + empty;
   return r;
}

function downloadSizeLine(est, empty) {
   var parts = [];
   if (est.lights.files > 0) parts.push(est.lights.files + " sub-frame(s), " + formatBytes(est.lights.bytes));
   if (est.calibration && est.calibration.sets > 0) {
      parts.push(est.calibration.sets + " calibration set(s), " + formatBytes(est.calibration.bytes));
   }
   var linked = est.lights.linked || 0;
   if (parts.length === 0 && linked > 0) {
      return { text: "Nothing to download: " + linked + " sub-frame(s) will be linked to the library.", warn: false };
   }
   if (parts.length === 0) {
      // Every ticked night is one of the empty ones: the line about them, added after, says why.
      if (est.noMatch && !(empty && est.emptyNights.length === est.nights)) {
         return { text: "Nothing to download: no sub-frame of the ticked nights matches the filters and Kept sub-frames only.", warn: false };
      }
      if (empty && est.lights.here === 0 && !(est.calibration && est.calibration.here > 0)) {
         return { text: "Nothing to download.", warn: false };
      }
      return { text: "Nothing to download: the ticked nights are here already" +
                     (est.calibration && est.calibration.here > 0 ? ", with their calibration." : "."), warn: false };
   }
   var text = "To download: " + parts.join(" + ");
   if (parts.length > 1) text += " (" + formatBytes(est.bytes) + " in all)";
   text += ".";
   if (linked > 0) text += " " + linked + " more sub-frame(s) will be linked to the library.";
   var short = null;
   for (var d = 0; d < est.disks.length; ++d) {
      if (est.disks[d].free !== null && est.disks[d].bytes > est.disks[d].free) { short = est.disks[d]; break; }
   }
   if (short) {
      return { text: text + " Not enough room on " + short.volume + ": " + formatBytes(short.bytes) + " needed, " +
                     formatBytes(short.free) + " free.", warn: true };
   }
   var known = est.disks.filter(function(x) { return x.free !== null; });
   if (known.length === 1) text += " " + formatBytes(known[0].free) + " free on the disk.";
   return { text: text, warn: false };
}

// ----------------------------------------------------------------------------
// The new nights of every object at once (jjmartres/nebulis#98)
// ----------------------------------------------------------------------------

/**
 * What Fetch new nights would bring, without downloading. An object counts when it was downloaded here before
 * (a sub-frame of it is in its lights folder); its new nights are the ones after the last night on disk with no
 * sub-frame here yet. An older night left out on purpose, or a night taken with some filters only, stays as it is,
 * and an object never downloaded is left for a first download by hand.
 * `options`: { keptOnly (default true), isCancelled() }. `sizeOf(path)` gives a local file's size or -1, and
 * `folderExists(path)` says whether a folder is there; both read the disk when left out.
 * Returns { objects: [{ object, nights, files, bytes }], files, bytes, checked, errors: [{ object, message }] }.
 */
function planNewNights(client, objects, options, sizeOf, folderExists) {
   var opts = options || {};
   var size = sizeOf || localFileSize;
   var exists = folderExists || function(p) { return typeof File !== "undefined" && File.directoryExists(p); };
   var out = { objects: [], files: 0, bytes: 0, checked: 0, errors: [] };
   var list = objects || [];
   for (var i = 0; i < list.length; ++i) {
      if (opts.isCancelled && opts.isCancelled()) break;
      var obj = list[i];
      var objId = obj.id || obj.name;
      var folders = objectFolders(client.config, obj);
      if (!exists(folders.workspace)) continue;
      out.checked++;
      try {
         var sessions = client.fetchSessions(objId);
         var dates = [];
         for (var s = 0; s < sessions.length; ++s) {
            if (sessions[s].date && dates.indexOf(sessions[s].date) < 0) dates.push(sessions[s].date);
         }
         if (dates.length === 0) continue;
         var plan = planSubframeFiles(client.listSubframes(objId, { dates: dates, filters: [], keptOnly: opts.keptOnly !== false }),
                                      folders.lights, size);
         // The last night with a sub-frame on disk: what comes after it is new.
         var last = "";
         for (var k = 0; k < plan.skip.length; ++k) {
            if (String(plan.skip[k].file.night) > last) last = String(plan.skip[k].file.night);
         }
         if (!last) continue;
         var started = {};
         for (var h = 0; h < plan.skip.length; ++h) started[plan.skip[h].file.night] = true;
         var item = { object: obj, nights: [], files: 0, bytes: 0 };
         for (var f = 0; f < plan.fetch.length; ++f) {
            var file = plan.fetch[f].file;
            var night = String(file.night);
            if (night <= last || started[night]) continue;
            if (item.nights.indexOf(night) < 0) item.nights.push(night);
            item.files++;
            item.bytes += file.size || 0;
         }
         if (item.nights.length === 0) continue;
         item.nights.sort();
         out.objects.push(item);
         out.files += item.files;
         out.bytes += item.bytes;
      } catch (e) {
         out.errors.push({ object: obj.name || objId, message: e.message });
      }
   }
   return out;
}

/**
 * Downloads a planNewNights plan, one object after the other, as Download does for each: every filter of the
 * new nights, the same kept-only choice, the matched calibration unless `options.calibrations` is false.
 * A stop ends the run after the current file. Returns { objects: [{ object, nights, result | error }], stopped }.
 */
function runNewNights(client, plan, options, hooks) {
   var opts = options || {};
   var h = hooks || {};
   var log = h.log || function() {};
   var out = { objects: [], stopped: false };
   var items = plan.objects || [];
   for (var i = 0; i < items.length; ++i) {
      if (h.isCancelled && h.isCancelled()) { out.stopped = true; break; }
      var item = items[i];
      log("Object " + (i + 1) + " of " + items.length + ": " + (item.object.name || item.object.id) + ", " +
          item.nights.length + " new night(s)");
      try {
         var r = runDownload(client, item.object, { dates: item.nights, filters: [], keptOnly: opts.keptOnly !== false },
                             { calibrations: opts.calibrations !== false }, h);
         out.objects.push({ object: item.object, nights: item.nights, result: r });
         if (r.stopped) { out.stopped = true; break; }
      } catch (e) {
         log("Could not download " + (item.object.name || item.object.id) + ": " + e.message);
         out.objects.push({ object: item.object, nights: item.nights, error: e.message });
      }
   }
   return out;
}

/** What a planNewNights plan will bring, for the question before the download. */
function newNightsPlanText(plan) {
   var lines = [];
   if (plan.objects.length === 0) {
      lines.push(plan.checked > 0
         ? "No new night: the " + plan.checked + " object(s) downloaded here are up to date."
         : "No object downloaded here yet: download an object once, from its nights, and Fetch new nights keeps it up to date.");
   } else {
      lines.push("New nights for " + plan.objects.length + " object(s):");
      for (var i = 0; i < plan.objects.length; ++i) {
         var it = plan.objects[i];
         lines.push("• " + (it.object.name || it.object.id) + ": " + it.nights.join(", ") + " (" + it.files + " sub-frame(s), " +
                    formatBytes(it.bytes) + ")");
      }
      lines.push("");
      lines.push("In all: " + plan.files + " sub-frame(s), " + formatBytes(plan.bytes) + ", with every filter of these nights" +
                 ", plus their matching calibration when it is ticked.");
   }
   if (plan.errors.length > 0) {
      lines.push("");
      lines.push("Could not check:");
      for (var e = 0; e < plan.errors.length; ++e) lines.push("• " + plan.errors[e].object + ": " + plan.errors[e].message);
   }
   return lines.join("\n");
}

/** The summary after runNewNights: one line per object. */
function newNightsSummaryText(run) {
   var lines = [run.stopped ? "Fetch new nights stopped." : "New nights fetched.", ""];
   for (var i = 0; i < run.objects.length; ++i) {
      var o = run.objects[i];
      var name = o.object.name || o.object.id;
      if (o.error) {
         lines.push("• " + name + ": failed, " + o.error);
         continue;
      }
      var l = o.result.lights;
      var parts = [o.nights.length + " night(s)", l.downloaded + " file(s) downloaded"];
      if (l.linked > 0) parts.push(l.linked + " linked");
      if (l.failed && l.failed.length > 0) parts.push(l.failed.length + " failed");
      if (o.result.calibration && o.result.calibration.needed) parts.push(o.result.calibration.downloaded + " calibration set(s)");
      if (o.result.calibrationError) parts.push("calibration not fetched");
      lines.push("• " + name + ": " + parts.join(", "));
   }
   if (run.stopped) lines.push("", "Fetch new nights again to get the rest: the files already here are skipped.");
   else lines.push("", "Next, in WBPP: + Directory with each object's lights folder, as after Download.");
   return lines.join("\n");
}

// ----------------------------------------------------------------------------
// The downloaded folders, for WBPP's + Directory (jjmartres/nebulis#102)
// ----------------------------------------------------------------------------

/**
 * "mac", "windows" or "unix" from currentPlatform(). corePlatform's exact spelling on macOS is not "MACOSX" (the
 * clipboard got the Linux tools there), so any spelling with mac, osx or darwin counts, and a system with
 * macOS's own folders counts too.
 */
function platformKind(platform) {
   var p = String(platform || "").toLowerCase();
   if (p.indexOf("mac") !== -1 || p.indexOf("osx") !== -1 || p.indexOf("darwin") !== -1) return "mac";
   if (p.indexOf("win") !== -1) return "windows";
   if (typeof File !== "undefined" && typeof File.directoryExists === "function" && File.directoryExists("/System/Library/CoreServices")) return "mac";
   return "unix";
}

/**
 * The system PixInsight runs on, as it names it: System.platform, or the older corePlatform (which PixInsight now
 * calls deprecated in its console) when System.platform is not there. "" outside PixInsight.
 */
function currentPlatform() {
   if (typeof System !== "undefined" && System && System.platform) return String(System.platform);
   return typeof corePlatform !== "undefined" ? String(corePlatform) : "";
}

/** The program that shows `dir` in the system's file manager, on `platform` (currentPlatform()). */
function revealFolderCommand(platform, dir) {
   var kind = platformKind(platform);
   if (kind === "windows") return { program: "explorer", args: [String(dir).split("/").join("\\")] };
   if (kind === "mac") return { program: "/usr/bin/open", args: [dir] };
   return { program: "xdg-open", args: [dir] };
}

/**
 * The programs that put `text` on the clipboard, to try in order: pbcopy (then AppleScript) on macOS,
 * PowerShell on Windows, wl-copy, xclip or xsel on Linux. The text is always an argument: a shell pipes
 * its `$1` into the tool, so nothing in a path is ever run.
 */
function copyTextCommands(platform, text) {
   var value = String(text);
   var pipe = "printf %s \"$1\" | ";
   var kind = platformKind(platform);
   if (kind === "mac") {
      var quoted = "\"" + value.split("\\").join("\\\\").split("\"").join("\\\"") + "\"";
      return [
         { program: "/bin/sh", args: ["-c", pipe + "/usr/bin/pbcopy", "sh", value] },
         { program: "/usr/bin/osascript", args: ["-e", "set the clipboard to " + quoted] }
      ];
   }
   if (kind === "windows") {
      var script = "Set-Clipboard -Value " + powershellQuoted(value);
      return [{ program: "powershell", args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", powershellEncoded(script)] }];
   }
   return [
      { program: "sh", args: ["-c", pipe + "wl-copy", "sh", value] },
      { program: "sh", args: ["-c", pipe + "xclip -selection clipboard", "sh", value] },
      { program: "sh", args: ["-c", pipe + "xsel --clipboard --input", "sh", value] }
   ];
}

/**
 * Runs a short command and waits for it, up to 10 s: { ok, why }. `ok` when it ran and exited with 0;
 * `why` says what went wrong otherwise ("not started", "exit 1: <its error output>", "timed out").
 */
function runShortCommand(cmd) {
   if (typeof ExternalProcess === "undefined") return { ok: false, why: "no ExternalProcess" };
   try {
      var proc = new ExternalProcess;
      if (!proc.start(cmd.program, cmd.args)) return { ok: false, why: "not started" };
      var t0 = Date.now();
      while ((proc.isStarting || proc.isRunning) && Date.now() - t0 < 10000) {
         processUIMessages();
         sleepMs(20);
      }
      if (proc.isRunning) {
         try { proc.terminate(); } catch (e) {}
         return { ok: false, why: "timed out" };
      }
      if (proc.exitCode === 0) return { ok: true, why: "" };
      var err = "";
      try { err = String(proc.stderr.utf8ToString()).trim().split("\n")[0]; } catch (e2) { err = ""; }
      return { ok: false, why: "exit " + proc.exitCode + (err ? ": " + err : "") };
   } catch (e) {
      return { ok: false, why: e.message || String(e) };
   }
}

/** Puts `text` on the clipboard: { ok, tried, platform }. `tried` names each tool that failed, and why. */
function copyToClipboard(text) {
   var platform = currentPlatform();
   var cmds = copyTextCommands(platform, text);
   var tried = [];
   for (var i = 0; i < cmds.length; ++i) {
      var r = runShortCommand(cmds[i]);
      if (r.ok) return { ok: true, tried: tried, platform: platform };
      var tool = cmds[i].program === "/bin/sh" || cmds[i].program === "sh" ? cmds[i].args[1].split("| ")[1] : cmds[i].program;
      tried.push(tool + ": " + r.why);
   }
   return { ok: false, tried: tried, platform: platform };
}

/**
 * Shows `path` in the file manager, or the nearest folder of it that exists (before a first download).
 * Returns the folder shown, or "" when none could be. Explorer exits with 1 even when it opened the
 * folder, so a start is enough there.
 */
function revealFolder(path) {
   var dir = existingFolderOf(path);
   if (!dir) return { ok: false, folder: "", why: "no folder", platform: currentPlatform() };
   var platform = currentPlatform();
   var cmd = revealFolderCommand(platform, dir);
   if (platformKind(platform) === "windows") {
      try {
         var proc = new ExternalProcess;
         return proc.start(cmd.program, cmd.args) ? { ok: true, folder: dir, why: "", platform: platform }
                                                  : { ok: false, folder: dir, why: "explorer: not started", platform: platform };
      } catch (e) {
         return { ok: false, folder: dir, why: "explorer: " + (e.message || e), platform: platform };
      }
   }
   var r = runShortCommand(cmd);
   return { ok: r.ok, folder: dir, why: r.ok ? "" : cmd.program + ": " + r.why, platform: platform };
}

/** The lights part of a download's summary, as the dialog shows it. */
function lightsSummaryText(lights) {
   if (lights.asZip) {
      return "Lights download completed." +
             (lights.unpacked ? "" : "\n\nThe archive could not be unpacked automatically. Unzip subframes.zip in that folder.");
   }
   var msg = (lights.stopped ? "Lights download stopped." : "Lights download completed.") + "\n\n" +
             "• Downloaded: " + lights.downloaded + " file(s)\n" +
             "• Already here: " + lights.skipped + " file(s)";
   if (lights.linked > 0) msg += "\n• Linked to the library: " + lights.linked + " file(s)";
   if (lights.linkFailed > 0) msg += "\n• Downloaded because a link could not be made: " + lights.linkFailed + " file(s)";
   if (lights.stopped) {
      msg += "\n• Not fetched: " + lights.notFetched + " file(s)" +
             (lights.cut > 0 ? ", " + lights.cut + " of them cut halfway (kept as .part, resumed next time)" : "");
   }
   if (lights.failed.length > 0) msg += "\n• Failed: " + lights.failed.length + " file(s)";
   if (lights.failed.length > 0 || lights.stopped) msg += "\n\nDownload again to fetch the rest: the files already here are skipped.";
   return msg;
}

/** The calibration part of a download's summary, as the dialog shows it. */
function calibrationSummaryText(cal, issues) {
   if (!cal.needed) return "No calibration needed: these lights are already calibrated.";
   var errors = 0;
   for (var q = 0; q < issues.length; ++q) if (issues[q].severity === "error") errors++;
   var msg = "Calibration frames: " + cal.downloaded + " set(s) downloaded, " + cal.here + " already here" +
             (cal.failed.length > 0 ? ", " + cal.failed.length + " failed" : "") +
             (cal.stopped && cal.notFetched > 0 ? ", " + cal.notFetched + " not fetched (stopped)" : "") + ".";
   if (issues.length > 0) {
      msg += "\n• " + errors + " missing, " + (issues.length - errors) + " to check (see the log).";
   }
   return msg;
}

// ----------------------------------------------------------------------------
// Publishing a finished picture: one run for the dialog's Publish button and NebulisAPI.publish
// ----------------------------------------------------------------------------

/** What a viewer key is told when it tries to publish or upload. */
/** The Settings status when the server refuses the key (401), with where Nebulis makes one. */
var API_KEY_REJECTED = "Status: API Key required or invalid (in Nebulis: Settings → API keys)";

var ADMIN_KEY_NEEDED = "Publishing needs an admin API key, and the key in the connector's Settings is a viewer key (read-only).\n\n" +
   "Signed in to Nebulis as an admin, create a key in Settings → API keys, then paste it in ⚙ Settings here.";

/** An error of an upload, with the admin-key explanation when the server refused a viewer key. */
function uploadError(err) {
   if (err && err.code === "FORBIDDEN") return nebulisError("FORBIDDEN", ADMIN_KEY_NEEDED, 403);
   return err;
}

/** Whether the view still looks linear (not stretched): saved as a picture it would come out almost black. */
function isLinearView(view) {
   try { return view.image.median() < 0.01; } catch (e) { return false; }
}

// ----------------------------------------------------------------------------
// The picture to publish and the chosen object (jjmartres/nebulis#100)
// ----------------------------------------------------------------------------

/** The numbers of a sexagesimal or decimal text: "05h 35m 17.3s", "05 35 17.3", "5:35:17", "-05° 23′ 28″", "5.588". */
function sexagesimalParts(text) {
   var nums = String(text).match(/\d+(?:\.\d+)?|\.\d+/g);
   if (!nums) return null;
   var value = parseFloat(nums[0]) + (nums.length > 1 ? parseFloat(nums[1]) / 60 : 0) + (nums.length > 2 ? parseFloat(nums[2]) / 3600 : 0);
   return isFinite(value) ? { value: value, single: nums.length === 1 } : null;
}

/** A library object's RA in degrees, or null. Nebulis keeps it in hours; a lone number above 24 can only be degrees. */
function raDegrees(ra) {
   if (ra === null || ra === undefined || ra === "") return null;
   if (typeof ra === "number") return isFinite(ra) ? ((ra <= 24 ? ra * 15 : ra) % 360) : null;
   var p = sexagesimalParts(ra);
   if (!p) return null;
   return (p.single && p.value > 24 ? p.value : p.value * 15) % 360;
}

/** A library object's declination in degrees, or null. The minus may be a typographic one. */
function decDegrees(dec) {
   if (dec === null || dec === undefined || dec === "") return null;
   if (typeof dec === "number") return isFinite(dec) ? dec : null;
   var p = sexagesimalParts(dec);
   if (!p || p.value > 90) return null;
   return /^\s*[-−]/.test(String(dec)) ? -p.value : p.value;
}

/** The angle between two points of the sky, in degrees. */
function angularDistance(ra1, dec1, ra2, dec2) {
   var r = Math.PI / 180;
   var a = Math.sin((dec2 - dec1) * r / 2);
   var b = Math.sin((ra2 - ra1) * r / 2);
   var h = a * a + Math.cos(dec1 * r) * Math.cos(dec2 * r) * b * b;
   return 2 * Math.asin(Math.min(1, Math.sqrt(h))) / r;
}

/**
 * Where a library object is: { ra, dec, radius } in degrees, `radius` half its largest size (0 when unknown).
 * Null for an object that moves (planet, comet, the Moon...) or has no coordinates.
 */
function objectSkyPosition(obj) {
   if (!obj || /planet|comet|asteroid|moon|sun|solar|satellite|minor/i.test(String(obj.type || ""))) return null;
   var ra = raDegrees(obj.ra);
   var dec = decDegrees(obj.dec);
   if (ra === null || dec === null) return null;
   var sizes = String(obj.sizeArcmin || "").match(/\d+(?:\.\d+)?/g) || [];
   var largest = 0;
   for (var i = 0; i < sizes.length; ++i) largest = Math.max(largest, parseFloat(sizes[i]));
   return { ra: ra, dec: dec, radius: largest / 2 / 60 };
}

/** { ra, dec } from what imageToCelestial or a property gives: a Point (x = RA, y = Dec), an Array or a Vector. */
function celestialPoint(p) {
   if (!p) return null;
   var ra = p.x !== undefined ? p.x : (typeof p.at === "function" ? p.at(0) : p[0]);
   var dec = p.y !== undefined ? p.y : (typeof p.at === "function" ? p.at(1) : p[1]);
   return (typeof ra === "number" && typeof dec === "number" && isFinite(ra) && isFinite(dec)) ? { ra: ra, dec: dec } : null;
}

/**
 * Where the picture points, from its astrometric solution (ImageSolver, WBPP, SPFC): { ra, dec, radius } in
 * degrees, `radius` from the center to a corner (null when PixInsight only gives the reference point).
 * Null without a solution: such a picture is not checked.
 */
function viewSkyPosition(view) {
   if (!view || view.isNull) return null;
   var win = view.window;
   try {
      if (win && win.hasAstrometricSolution && typeof win.imageToCelestial === "function" && typeof Point !== "undefined") {
         var w = view.image.width;
         var h = view.image.height;
         var c = celestialPoint(win.imageToCelestial(new Point(w / 2, h / 2)));
         if (c) {
            var corner = celestialPoint(win.imageToCelestial(new Point(0, 0)));
            return { ra: c.ra, dec: c.dec, radius: corner ? angularDistance(c.ra, c.dec, corner.ra, corner.dec) : null };
         }
      }
   } catch (e) { /* the reference point below */ }
   try {
      if (typeof view.propertyValue === "function") {
         var ref = celestialPoint(view.propertyValue("PCL:AstrometricSolution:ReferenceCelestialCoordinates"));
         if (ref) return { ra: ref.ra, dec: ref.dec, radius: null };
      }
   } catch (e) { /* no solution */ }
   return null;
}

/** A number of degrees as people read it: 0.4° as 24′, 3.21° as 3.2°. */
function formatDegrees(deg) {
   return deg < 1 ? Math.round(deg * 60) + "′" : (Math.round(deg * 10) / 10) + "°";
}

/**
 * Whether the picture (viewSkyPosition) shows the object: { checked, inField, distance, limit, text }.
 * In the field: the center is closer to the object than the picture's center-to-corner distance (1° when only the
 * reference point is known) plus half the object's size. `checked` is false, and nothing is said, when either
 * position is unknown.
 */
function publishTargetCheck(obj, picture) {
   var target = objectSkyPosition(obj);
   if (!target || !picture) return { checked: false, inField: null, distance: null, limit: null, text: "" };
   var distance = angularDistance(picture.ra, picture.dec, target.ra, target.dec);
   var limit = (picture.radius !== null && picture.radius !== undefined ? picture.radius : 1) + target.radius;
   var inField = distance <= limit;
   var name = obj.name || obj.id;
   return {
      checked: true, inField: inField, distance: distance, limit: limit,
      text: inField ? "" : "The picture's astrometric solution puts its center " + formatDegrees(distance) + " away from " + name +
                           ", which is outside the picture (" + formatDegrees(limit) + " at most): it may be of another object."
   };
}

// ----------------------------------------------------------------------------
// A picture's processing history, sent with it (jjmartres/nebulis#101)
// ----------------------------------------------------------------------------

/** The processes of a ProcessContainer (or an Array), by id, oldest first. */
function containerProcessIds(container) {
   var out = [];
   if (!container) return out;
   var n = typeof container.length === "number" ? container.length : 0;
   for (var i = 0; i < n; ++i) {
      var p = typeof container.at === "function" ? container.at(i) : container[i];
      if (!p) continue;
      var id = typeof p.processId === "function" ? p.processId() : p.processId;
      if (id) out.push(String(id));
   }
   return out;
}

/**
 * The processes applied to `view`, oldest first: the history its file brought (initialProcessing), then the
 * ones applied since it was opened (processing). Empty when PixInsight gives neither.
 */
function viewProcessHistory(view) {
   var before = [];
   var since = [];
   try { before = containerProcessIds(view.initialProcessing); } catch (e) { /* no stored history */ }
   try { since = containerProcessIds(view.processing); } catch (e) { /* none this session */ }
   return before.concat(since);
}

/** The most of the history the notes take: past it, the oldest steps are left out. */
var PROCESS_HISTORY_MAX = 1500;

/**
 * The history as the picture's notes in Nebulis: "Processed in PixInsight: ImageIntegration > SPCC >
 * HistogramTransformation x2". The same process twice in a row counts once, x2. ASCII only: the notes go
 * through curl's command line, which Windows may garble past it. "" without a history.
 */
function processHistoryText(ids) {
   var steps = [];
   for (var i = 0; i < (ids || []).length; ++i) {
      var last = steps[steps.length - 1];
      if (last && last.id === ids[i]) last.count++;
      else steps.push({ id: ids[i], count: 1 });
   }
   if (steps.length === 0) return "";
   var parts = steps.map(function(s) { return s.count > 1 ? s.id + " x" + s.count : s.id; });
   var head = "Processed in PixInsight: ";
   var text = head + parts.join(" > ");
   var cut = 0;
   while (text.length > PROCESS_HISTORY_MAX && cut < parts.length - 1) {
      cut++;
      text = head + "(" + cut + " earlier step(s)) > " + parts.slice(cut).join(" > ");
   }
   return text;
}

/**
 * A copy of `view`'s image in a temporary file: JPEG 8-bit, or TIFF 16-bit. The copy goes
 * through a hidden window, so the user's own window keeps its file and its history.
 */
function exportImageForUpload(view, asTiff) {
   var img = view.image;
   var tmpDir = File.systemTempDirectory || "/tmp";
   var path = tmpDir + "/" + safePathPart(view.id) + "_" + Date.now() + (asTiff ? ".tif" : ".jpg");
   var copy = new ImageWindow(img.width, img.height, img.numberOfChannels, asTiff ? 16 : 8, false, img.isColor, "NebulisExport");
   try {
      // UndoFlag_NoSwapFile (pjsr/UndoFlag.jsh): no undo data for a copy that is thrown away.
      copy.mainView.beginProcess(typeof UndoFlag_NoSwapFile !== "undefined" ? UndoFlag_NoSwapFile : 0xffffffff);
      copy.mainView.image.assign(img);
      copy.mainView.endProcess();
      if (!copy.saveAs(path, false, false, false, false)) throw new Error("PixInsight could not write " + path);
   } finally {
      copy.forceClose();
   }
   return path;
}

/**
 * Publishes `view` to `obj` as a processed image, as Project Sync's Publish does: exported from a hidden
 * copy (JPEG, or TIFF 16-bit with `format: "tiff"`), filed under the night when `nights` has one, under the
 * last with a processing run tying them all when it has several, under the object when none.
 * `options`: { title, nights, format, markProcessed, allowLinear }. A linear view is refused (code
 * LINEAR_IMAGE) unless `allowLinear`. Returns { object, view, nights, format, runId, image, processed }.
 */
function runPublish(client, obj, view, options, hooks) {
   var opts = options || {};
   var h = hooks || {};
   var log = h.log || function() {};
   var objId = obj.id || obj.name;
   if (!opts.allowLinear && isLinearView(view)) {
      throw nebulisError("LINEAR_IMAGE", "\"" + view.id + "\" looks linear (not stretched yet): saved as a picture it would look almost " +
                         "black in Nebulis. Stretch it first, or publish it anyway with allowLinear.", 0);
   }
   if (!opts.allowOtherObject) {
      var check = publishTargetCheck(obj, viewSkyPosition(view));
      if (check.checked && !check.inField) {
         throw nebulisError("OTHER_OBJECT", check.text + " Pick the right object, or publish it anyway with allowOtherObject.", 0);
      }
   }
   var dates = (opts.nights || []).slice().sort();
   var asTiff = String(opts.format || "jpeg").toLowerCase() === "tiff";
   var title = String(opts.title || obj.name || objId);
   var notes = opts.history === false ? "" : processHistoryText(viewProcessHistory(view));
   var file = null;
   try {
      log("Exporting " + view.id + " as " + (asTiff ? "TIFF 16-bit" : "JPEG") + "...");
      file = exportImageForUpload(view, asTiff);
      log("Uploading " + formatBytes(getFileSize(file)) + " to " + (obj.name || objId) +
          (dates.length > 0 ? " (" + dates.join(", ") + ")" : "") + "...");
      if (notes) log(notes);
      var runId = dates.length > 1 ? client.createProcessingRun(objId, dates, title, notes) : null;
      // Several nights: filed under the last one and tied to all of them, as the web app does.
      var image = client.uploadProcessedImage(objId, dates.length > 0 ? dates[dates.length - 1] : null, file, title, runId, h, notes);
      log("Published " + view.id + " to Nebulis.");
      var out = { object: { id: objId, name: obj.name || objId }, view: view.id, nights: dates, format: asTiff ? "tiff" : "jpeg",
                  runId: runId, image: image, history: notes, processed: false, processedError: null };
      if (opts.markProcessed) {
         try {
            client.setProcessingStatus(objId, "processed");
            out.processed = true;
         } catch (stErr) {
            out.processedError = stErr.message;
         }
      }
      return out;
   } catch (err) {
      throw uploadError(err);
   } finally {
      if (file && File.exists(file)) File.remove(file);
   }
}

// ----------------------------------------------------------------------------
// Script API: what another script, or an agent through an MCP server, calls.
//
//    #include "<PixInsight>/src/scripts/Nebulis/NebulisCore.js"
//    JSON.stringify(NebulisAPI.sessions("NGC 6888"));
//
// Every function takes plain arguments and returns plain JSON; it uses the server and API key saved in the
// connector's Settings, which the caller never sees. A failure throws an Error with `code` (the server's,
// or NOT_FOUND, AMBIGUOUS, BAD_ARGUMENT, NETWORK_ERROR...) and the HTTP `status`; JSON.stringify of it
// gives { code, status, message }. Nothing opens a window or a message box.
// ----------------------------------------------------------------------------

/** The server takes at most this many decisions per request. */
var REVIEW_BATCH_SIZE = 500;

/** Copies the listed fields of `from` that it has, so a script gets the same keys whatever the server adds. */
function pickFields(from, names) {
   var out = {};
   for (var i = 0; i < names.length; ++i) {
      var v = from[names[i]];
      out[names[i]] = v === undefined ? null : JSON.parse(JSON.stringify(v));
   }
   return out;
}

/** What NebulisAPI.object returns for a library object. */
function objectSummary(obj) {
   var out = pickFields(obj, ["id", "catalogId", "name", "type", "constellation", "ra", "dec", "sizeArcmin", "magnitude",
                              "primaryTelescopeId", "processingStatus", "sessionCount", "lastSessionDate"]);
   out.aliases = Array.isArray(obj.aliases) ? obj.aliases.slice() : [];
   out.nicknames = Array.isArray(obj.nicknames) ? obj.nicknames.slice() : [];
   out.telescopeIds = Array.isArray(obj.telescopeIds) ? obj.telescopeIds.slice() : [];
   return out;
}

/**
 * A telescope as NebulisAPI.telescopes returns it: what it is and shoots with, never how Nebulis reaches it
 * (hostname, share, user, password, local path, transports).
 */
function telescopeSummary(t) {
   var out = pickFields(t, ["id", "name", "model", "kind", "color", "sessionCount", "rig", "activeOpticalConfigId"]);
   out.archived = !!t.archivedAt;
   out.usedFilters = Array.isArray(t.usedFilters) ? t.usedFilters.slice() : [];
   out.opticalConfigs = Array.isArray(t.opticalConfigs) ? JSON.parse(JSON.stringify(t.opticalConfigs)) : [];
   return out;
}

/** The active site as NebulisAPI.site returns it. */
function siteSummary(s) {
   var out = pickFields(s, ["id", "name", "latitude", "longitude", "timezone", "bortleClass", "darkness"]);
   out.minAltitude = typeof s.minAlt === "number" ? s.minAlt : null;
   return out;
}

/** A path compared the same way on Windows and elsewhere. */
function samePathKey(p) {
   return String(p).split("\\").join("/");
}

/**
 * One night of NebulisAPI.analysis from the server's report: each frame with its night, its filter and where a
 * download puts it (`listed` maps a library path to its sub-frame list entry).
 */
function analysisNight(report, date, listed, lightsDir) {
   var frames = Array.isArray(report.frames) ? report.frames : [];
   var out = [];
   for (var i = 0; i < frames.length; ++i) {
      var f = frames[i];
      var entry = listed[f.path] || null;
      out.push({
         path: f.path,
         name: f.name,
         night: entry ? entry.night : date,
         filter: entry ? (entry.filter || null) : null,
         timestamp: f.timestamp || null,
         metrics: f.metrics || null,
         verdict: f.verdict || null,
         review: f.review || null,
         kept: !!f.kept,
         localPath: entry ? subframeLocalPath(lightsDir, entry) : null
      });
   }
   return { date: report.date || date, measured: report.measured || 0, total: report.total || frames.length,
            graded: report.graded !== false, reference: report.reference || null, frames: out };
}

/** The last `n` parts of a path, joined with "/". */
function pathTail(p, n) {
   var parts = samePathKey(p).split("/");
   return parts.slice(Math.max(0, parts.length - n)).join("/");
}

/**
 * Splits review decisions into the frames of the object and the rest. A frame is named by its library path, by the
 * `localPath` a download under `workspace` gives it, or by where any download put it: a path ending in
 * `[RIG_…/]lights/<night>/<filter>/<file>`, whatever folder holds it. Returns { entries: [{ frame, path, keep }],
 * unmatched: [{ frame, message }] }; a bad `keep` is unmatched too.
 */
function matchReviewFrames(decisions, listed, lightsDir, workspace) {
   var exact = {};
   var byTail = {};
   var root = workspace ? samePathKey(workspace) + "/" : null;
   for (var i = 0; i < listed.length; ++i) {
      var local = samePathKey(subframeLocalPath(lightsDir, listed[i]));
      exact[samePathKey(listed[i].path)] = listed[i].path;
      exact[local] = listed[i].path;
      // What a download puts under its own folder, the same whatever that folder is.
      var rel = root && local.indexOf(root) === 0 ? local.substring(root.length) : pathTail(local, 4);
      var tail = pathTail(local, 3);
      (byTail[tail] = byTail[tail] || []).push({ rel: rel, path: listed[i].path });
   }
   var entries = [];
   var unmatched = [];
   for (var d = 0; d < decisions.length; ++d) {
      var dec = decisions[d] || {};
      var frame = dec.frame === undefined || dec.frame === null ? "" : String(dec.frame);
      var keep = dec.keep === undefined ? null : dec.keep;
      if (keep !== null && keep !== true && keep !== false) {
         unmatched.push({ frame: frame, message: "keep must be true, false or null." });
         continue;
      }
      var key = samePathKey(frame);
      var path = frame ? exact[key] : undefined;
      if (!path && frame) {
         var found = (byTail[pathTail(key, 3)] || []).filter(function(c) {
            return key === c.rel || key.substring(key.length - c.rel.length - 1) === "/" + c.rel;
         });
         // A frame of a rig and one with no rig can share their last parts: the longer match, the rig's, is the one.
         found.sort(function(a, b) { return b.rel.length - a.rel.length; });
         if (found.length > 0) path = found[0].path;
      }
      if (!path) {
         unmatched.push({ frame: frame, message: "Not a sub-frame of this object." });
         continue;
      }
      entries.push({ frame: frame, path: path, keep: keep });
   }
   return { entries: entries, unmatched: unmatched };
}

/** A view by id (an image's main view or a preview), or the active window's main view. Throws NOT_FOUND. */
function findView(viewId) {
   if (typeof ImageWindow === "undefined") throw nebulisError("NOT_AVAILABLE", "Publishing needs PixInsight's image windows.", 0);
   if (!viewId) {
      var win = ImageWindow.activeWindow;
      if (!win || win.isNull) throw nebulisError("NOT_FOUND", "No image window is open.", 0);
      return win.mainView;
   }
   var view = (typeof View !== "undefined" && typeof View.viewById === "function") ? View.viewById(String(viewId)) : null;
   if ((!view || view.isNull) && typeof ImageWindow.windowById === "function") {
      var w = ImageWindow.windowById(String(viewId));
      if (w && !w.isNull) view = w.mainView;
   }
   if (!view || view.isNull) throw nebulisError("NOT_FOUND", "No view \"" + viewId + "\" is open in PixInsight.", 0);
   return view;
}

/**
 * Runs `work(hooks)` with progress, stop and log hooks built from a script's options ({ onProgress,
 * isCancelled, onLog }), or the console without them. The result gets `progress` (the last view).
 */
function withProgress(opts, work) {
   var printedAt = 0;
   var show = opts.onProgress
      ? function(v) { try { opts.onProgress(v); } catch (e) { /* a broken hook does not stop the run */ } }
      : function(v) {
           if (Date.now() - printedAt < 5000 && v.fraction < 1) return;
           printedAt = Date.now();
           console.writeln("[Nebulis] " + v.text);
        };
   var log = opts.onLog
      ? function(t) { try { opts.onLog(String(t)); } catch (e) { /* idem */ } }
      : function(t) { console.writeln("[Nebulis] " + t); };
   var progress = new DownloadProgress(show);
   progress.begin();
   try {
      var result = work({ log: log, progress: progress, isCancelled: opts.isCancelled, parallel: opts.parallel || nebulisConfig.parallelDownloads });
      if (result && typeof result === "object") result.progress = progress.view();
      return result;
   } finally {
      progress.end();
   }
}

// ==========================================
// Help shown inside the connector (? Help in the header)
// ==========================================
// Short and task-oriented; Nebulis's own Help page (/help?section=pixinsight) keeps the pictures and the five
// languages. Each <b>…</b> names a control of the dialog as the user sees it (tests/backend/pixinsightCore.test.ts checks
// that each one exists in NebulisConnector.js); <i>…</i> is a menu in Nebulis or a message.
var CONNECTOR_HELP = [
   { id: "start", title: "Getting started",
     html: "<p>The connector works with your Nebulis server: it lists your library, downloads nights and calibration " +
           "frames, and sends your work back to the object it belongs to.</p>" +
           "<ol><li>In Nebulis, open <i>Settings → API keys</i>, create a key named for this computer and copy it. " +
           "It is shown only once.</li>" +
           "<li>Here, click <b>⚙ Settings</b>. <b>Find</b> looks for your server on this network and fills in its address, " +
           "or type it, such as http://192.168.1.10:8080 (the server's address, not the repository URL).</li>" +
           "<li>Paste the key, click <b>Test Connection</b>, then <b>Save Settings</b>.</li></ol>" +
           "<p>The key has your access: an admin key can publish pictures and upload project files, a viewer key can " +
           "only browse and download.</p>" },
   { id: "library", title: "Library & Download",
     html: "<p>Pick an object in the list (<b>Search:</b> takes a name, a catalog number or an alias such as Crescent), " +
           "then tick what to download.</p>" +
           "<ul><li>The nights list: each night with its filters, sub-frames and rig (\"-\" when the night has no telescope, " +
           "as a linked folder's nights). Nights already downloaded come unticked: " +
           "<b>Tick new only</b> ticks the others, <b>Tick all</b> ticks them all. A night with <i>none in the library</i> " +
           "has no sub-frames to download: link or import its folder again with <i>Include sub-frames</i> ticked.</li>" +
           "<li><b>Filters</b>: the ones to download from those nights.</li>" +
           "<li><b>Kept sub-frames only</b> leaves out the frames rejected in Nebulis, by you or by Frame Analysis.</li>" +
           "<li><b>With matching darks, flats and bias</b> also downloads the calibration Nebulis matches to these lights, " +
           "the same choice as Export for stacking.</li>" +
           "<li><b>As one zip (built on the server)</b> downloads one archive instead of one file at a time. Off, a second " +
           "run only fetches what is missing, and a stopped run resumes where it stopped.</li></ul>" +
           "<p>Next to <b>Download</b>, a line says how many files and how much the ticks will bring, without what is already " +
           "there, and the room left on the disk. It turns red when the disk is short, and <b>Download</b> then asks first.</p>" +
           "<p><b>Download</b> writes the lights into a folder per night and filter, and the calibration next to them. " +
           "An object shot through several rigs gets one folder per rig, so WBPP never mixes them. Click it again " +
           "(<b>Stop</b>) to stop: the cut files stay, to resume next time.</p>" +
           "<p><b>Fetch new nights</b>, next to <b>Refresh</b>, does it for every object at once: for each object " +
           "downloaded here, it finds the nights taken since its last night on disk, says what it found and how much, " +
           "and asks before downloading them, one object after the other, with every filter and, when ticked, the " +
           "matching calibration. An older night left out stays out, and an object never downloaded is left alone.</p>" +
           "<p>Then, in WBPP, <i>+ Directory</i> wants the lights folder: <b>Copy path</b>, under the object's details, puts it " +
           "on the clipboard to paste in WBPP's folder dialog, and <b>Show folder</b> opens the object's folder in Finder, " +
           "Explorer or your file manager.</p>" },
   { id: "calibration", title: "Calibration Library",
     html: "<p>All the darks, flats, bias and flat darks of your Nebulis library, whatever object they were shot for.</p>" +
           "<ul><li><b>Filter Calibrations:</b> narrows the list by frame type, rig, linked object, gain or exposure.</li>" +
           "<li>Tick sets (<b>Select All</b> and <b>Deselect All</b> help), then <b>Download</b>.</li></ul>" +
           "<p>A set of flats shot through several filters, such as a DWARF's, shows one row per filter (and per camera " +
           "angle), since a flat calibrates only its own filter: each row downloads only its flats, and the lights of the " +
           "selected object tick only their filter's row. A download from Library & Download takes the same share.</p>" },
   { id: "project", title: "Project Sync & Publish",
     html: "<p>Keep your processing with the object, in Nebulis's <i>Project archives</i>.</p>" +
           "<ul><li><b>Sync Process Icons (.xpsm) to Nebulis...</b> uploads a saved process icons file.</li>" +
           "<li><b>Upload Project File or .zip...</b> uploads a project file, or a .zip of a whole project. Large files go up " +
           "in parts and resume after a cut.</li>" +
           "<li><b>Refresh Server Project Files</b> lists what the object already holds.</li></ul>" +
           "<p><b>Publish the finished picture</b>: open the picture in PixInsight, give it a title, choose the format and " +
           "the nights it was made from (the nights downloaded into the object's folder come ticked, or, before any " +
           "download, the ones ticked in Library & Download; a tick you change stays), then <b>Publish to Nebulis</b>. " +
           "<b>Mark the object as Processed</b> sets its " +
           "status. <b>With its processing history</b> sends the processes applied to the picture, in order, as its " +
           "notes in Nebulis. Publishing and uploading need an admin API key.</p>" +
           "<p>A picture with an astrometric solution (ImageSolver, or WBPP's) says where it points: when the object picked " +
           "in the list is not in it, <b>Publish to Nebulis</b> says so and asks first, as the wrong row may be picked. A " +
           "picture without a solution, or an object that moves (a planet, a comet), is published as it is.</p>" },
   { id: "settings", title: "Settings",
     html: "<ul><li><b>Download Directory / Projects Root:</b> where each object gets its folder.</li>" +
           "<li><b>Subfolder Names (inside Object folder):</b> the names of the lights, calibrations and project folders.</li>" +
           "<li><b>Save calibrations in a dedicated shared folder (instead of inside object folder)</b> keeps one calibration " +
           "folder for all objects.</li>" +
           "<li><b>Sub-frames downloaded at once:</b> one to four. Two is a good start; more helps on a fast network.</li>" +
           "<li><b>Enable Fast Download Acceleration (curl via ExternalProcess)</b> downloads with curl, which resumes and " +
           "runs in parallel. Windows 10 and later, macOS and most Linux systems include it.</li></ul>" },
   { id: "scripts", title: "Scripts & agents",
     html: "<p>A script or an agent can use the connector without its window. It loads NebulisCore.js, installed next " +
           "to this script, and calls NebulisAPI with the server and key saved in Settings:</p>" +
           "<pre>#include \"NebulisCore.js\"\nvar m31 = NebulisAPI.lookup(\"M31\");\nvar r = NebulisAPI.download(\"M31\", { keptOnly: true });</pre>" +
           "<p>It can browse the library, download, publish and upload. Each call returns JSON; a failure throws an error " +
           "with a code. docs/PIXINSIGHT.md, in the Nebulis repository on GitHub, lists every function.</p>" },
   { id: "trouble", title: "Troubleshooting",
     html: "<ul><li><i>API Key required or invalid</i>: create a key in Nebulis (<i>Settings → API keys</i>) and paste it " +
           "in <b>⚙ Settings</b>.</li>" +
           "<li><i>Nothing at the repository URL</i>: the integration is switched off in Nebulis, <i>Settings → " +
           "Integrations</i>.</li>" +
           "<li><b>Find</b> sees no server: it needs PowerShell (Windows), Perl or Python 3, and UDP port 47890 open to the " +
           "server. Type the address instead.</li>" +
           "<li><i>Files no longer on disk</i>: a linked folder is read again only when rescanned. Rescan it in Nebulis " +
           "and download again.</li>" +
           "<li><i>Too many requests</i>: the connector waits and tries again by itself.</li>" +
           "<li>A hand-installed connector does not update itself: download it again after a Nebulis upgrade.</li></ul>" }
];

/** The address of Nebulis's own Help page for the connector, on the server in Settings. */
function connectorHelpUrl(serverUrl) {
   var base = String(serverUrl || "").replace(/\/+$/, "");
   return (base || "http://<your Nebulis server>") + "/help?section=pixinsight";
}

var NebulisAPI = {
   /**
    * Raised when functions are added (2: object, analysis, review, telescopes, site, snr) and on a breaking
    * change of a function below (a removed or renamed field, a changed argument).
    */
   version: 2,

   /** A client on the saved settings, read again so a change made in the dialog counts. */
   client: function() {
      nebulisConfig.load();
      return new NebulisClient(nebulisConfig);
   },

   /** The object `ref` names (id, name, catalog number, alias, nickname), with the client that found it. */
   lookup: function(ref) {
      var client = this.client();
      return { client: client, object: resolveObject(client.fetchObjects(), ref) };
   },

   /**
    * The server, the connector and who the key acts as:
    * { apiVersion, connectorVersion, server: { url, version }, user: { username, displayName, role } | null }.
    */
   status: function() {
      var client = this.client();
      var res = client.request("GET", "/api/v1/meta/version");
      if (!res.ok) throw apiFailure(res, "The Nebulis server did not answer");
      return {
         apiVersion: this.version,
         connectorVersion: NEBULIS_VERSION,
         server: { url: client.normalizeBaseUrl(), version: (res.data && res.data.version) || null },
         user: client.fetchKeyOwner()
      };
   },

   /** The library's objects, those `search` finds when given (the dialog's search: name, catalog number, alias, nickname). */
   objects: function(search) {
      var all = this.client().fetchObjects();
      if (search === undefined || search === null || String(search).trim() === "") return all;
      return all.filter(function(o) { return objectMatchesSearch(o, search); });
   },

   /**
    * The object's nights, as GET …/sessions returns them, each with `downloaded`: every sub-frame of the night
    * is in the lights folder already, at the right size (kept sub-frames only unless `keptOnly` is false).
    * Options: { dest, keptOnly }. Returns { object: { id, name }, folder, sessions }.
    */
   sessions: function(ref, options) {
      var opts = options || {};
      var found = this.lookup(ref);
      var obj = found.object;
      var sessions = found.client.fetchSessions(obj.id);
      var dates = [];
      for (var i = 0; i < sessions.length; ++i) {
         if (sessions[i].date && dates.indexOf(sessions[i].date) < 0) dates.push(sessions[i].date);
      }
      var folders = objectFolders(nebulisConfig, obj, opts.dest);
      var done = [];
      if (dates.length > 0) {
         var files = found.client.listSubframes(obj.id, { dates: dates, filters: [], keptOnly: opts.keptOnly !== false });
         done = downloadedNights(files, folders.lights, localFileSize);
      }
      var out = [];
      for (var k = 0; k < sessions.length; ++k) {
         var night = JSON.parse(JSON.stringify(sessions[k]));
         night.downloaded = done.indexOf(sessions[k].date) >= 0;
         out.push(night);
      }
      return { object: { id: obj.id, name: obj.name || obj.id }, folder: folders.workspace, sessions: out };
   },

   /**
    * The stacking plan for these nights, as POST …/stacking-export/plan returns it (light groups, each with
    * its matched calibration sets and issues), plus `calibration`: the sets to fetch, each once, and what is
    * missing or doubtful, for the groups of `filters` (all when empty). Options: { dates (all nights when
    * left out), filters, includeNotKept, precalibrated }.
    */
   plan: function(ref, options) {
      var opts = options || {};
      var found = this.lookup(ref);
      var dates = (opts.dates && opts.dates.length > 0) ? opts.dates : this.nightsOf(found.client, found.object);
      var plan = found.client.fetchStackingPlan(found.object.id, dates, !!opts.includeNotKept, !!opts.precalibrated);
      plan.calibration = calibrationBundlesFor(plan, found.client.planFilters(found.object.id,
         { dates: dates, filters: opts.filters || [], keptOnly: !opts.includeNotKept }));
      return plan;
   },

   /**
    * The raw sub-frames of these nights, as POST …/subframes/list returns them ({ path, name, night, filter,
    * size, rig? }), each with `localPath` (where a download puts it) and `onDisk` (there already, at that
    * size). Options: { dates (all nights when left out), filters, keptOnly (default true), dest }.
    * Returns { object, folder, files, missing }: `missing` lists what the server lists but no longer finds.
    */
   subframes: function(ref, options) {
      var opts = options || {};
      var found = this.lookup(ref);
      var obj = found.object;
      var dates = (opts.dates && opts.dates.length > 0) ? opts.dates : this.nightsOf(found.client, obj);
      var files = found.client.listSubframes(obj.id, { dates: dates, filters: opts.filters || [], keptOnly: opts.keptOnly !== false });
      var folders = objectFolders(nebulisConfig, obj, opts.dest);
      var out = [];
      for (var i = 0; i < files.length; ++i) {
         var f = JSON.parse(JSON.stringify(files[i]));
         f.localPath = subframeLocalPath(folders.lights, files[i]);
         f.onDisk = localFileSize(f.localPath) === files[i].size;
         out.push(f);
      }
      return { object: { id: obj.id, name: obj.name || obj.id }, folder: folders.workspace, files: out,
               missing: found.client.lastMissing || [] };
   },

   /**
    * Downloads the object's lights and matched calibration, as Library & Download does: same layout
    * (`lights/<night>/<filter>/`, `calibrations/<darks|flats|flat-darks|bias>/<set>/`, one `RIG_…` folder each
    * with several rigs), same skip of the files already there, same `.part` resume, and manifest.json.
    * Options: { dest, dates (all nights when left out), filters, keptOnly (default true), calibrations (default
    * true), parallel (1 to 4, default from Settings), precalibrated, link, libraryDir, onProgress(view), isCancelled(),
    * onLog(text) }. `link` (true or false, default from Settings) puts a link to the library's own file in place of
    * a light this computer reads under `libraryDir` (default from Settings: the library's folder here) at the listed
    * size, unless Nebulis corrects its FILTER or IMAGETYP; `lights.linked` counts them.
    * `onProgress` gets DownloadProgress.view() (files, sets, bytes, speed, time left, text); `isCancelled` is
    * asked between files and while transfers run, and a stop keeps the `.part` files for the next run. Without
    * `onProgress` and `onLog`, both go to the console. Returns what runDownload returns, plus `progress`.
    */
   download: function(ref, options) {
      var opts = options || {};
      var found = this.lookup(ref);
      var dates = (opts.dates && opts.dates.length > 0) ? opts.dates : this.nightsOf(found.client, found.object);
      var pick = { dates: dates, filters: opts.filters || [], keptOnly: opts.keptOnly !== false };
      return withProgress(opts, function(hooks) {
         return runDownload(found.client, found.object, pick,
                            { dest: opts.dest, calibrations: opts.calibrations !== false, precalibrated: !!opts.precalibrated,
                              link: opts.link, libraryDir: opts.libraryDir }, hooks);
      });
   },

   /**
    * What `download` with the same options would bring, without downloading: { lights: { files, bytes, here, linked },
    * calibration: { sets, files, bytes, here } | null, calibrationError, files, bytes,
    * disks: [{ volume, folder, bytes, free }], enough }. `enough` is false when a disk has less room than
    * the download needs, null when the system does not say.
    */
   estimate: function(ref, options) {
      var opts = options || {};
      var found = this.lookup(ref);
      var dates = (opts.dates && opts.dates.length > 0) ? opts.dates : this.nightsOf(found.client, found.object);
      var pick = { dates: dates, filters: opts.filters || [], keptOnly: opts.keptOnly !== false };
      return estimateDownload(found.client, found.object, pick,
                              { dest: opts.dest, calibrations: opts.calibrations !== false, precalibrated: !!opts.precalibrated,
                                link: opts.link, libraryDir: opts.libraryDir });
   },

   /**
    * The new nights of every object downloaded here, as Fetch new nights finds them, without downloading:
    * { objects: [{ object, nights, files, bytes }], files, bytes, checked, errors }. Options: { keptOnly }.
    */
   newNights: function(options) {
      var opts = options || {};
      var client = this.client();
      var plan = planNewNights(client, client.fetchObjects(), { keptOnly: opts.keptOnly !== false });
      for (var i = 0; i < plan.objects.length; ++i) {
         var o = plan.objects[i].object;
         plan.objects[i].object = { id: o.id, name: o.name || o.id };
      }
      return plan;
   },

   /**
    * Downloads the new nights of every object downloaded here, one object after the other, as Fetch new nights
    * in Library & Download does. Options: { keptOnly, calibrations (default true), onProgress, isCancelled, onLog }.
    * Returns { plan, objects: [{ object, nights, result | error }], stopped, progress }.
    */
   fetchNewNights: function(options) {
      var opts = options || {};
      var client = this.client();
      var plan = planNewNights(client, client.fetchObjects(), { keptOnly: opts.keptOnly !== false });
      return withProgress(opts, function(hooks) {
         var run = runNewNights(client, plan, { keptOnly: opts.keptOnly !== false, calibrations: opts.calibrations !== false }, hooks);
         run.plan = { files: plan.files, bytes: plan.bytes, checked: plan.checked, errors: plan.errors };
         return run;
      });
   },

   /** The processed images already stored for the object (every night and the object's own), as the web app lists them. */
   images: function(ref) {
      var found = this.lookup(ref);
      var res = found.client.request("GET", "/api/v1/library/objects/" + encodeURIComponent(found.object.id) + "/processed-images");
      if (!res.ok) throw apiFailure(res, "Failed to list the processed images");
      return Array.isArray(res.data) ? res.data : [];
   },

   /** The project archives already stored for the object. */
   projects: function(ref) {
      var found = this.lookup(ref);
      return found.client.fetchProjectArchives(found.object.id);
   },

   /**
    * Publishes a view (by id; the active window's when left out) to the object, as Publish the finished
    * picture does. Options: { title, nights, format ("jpeg" or "tiff"), markProcessed, history (default true: the
    * processes applied to the view go as the picture's notes), allowLinear, allowOtherObject,
    * onProgress, isCancelled, onLog }. Needs an admin key: a viewer key gets FORBIDDEN.
    */
   publish: function(viewId, ref, options) {
      var opts = options || {};
      var view = findView(viewId);
      var found = this.lookup(ref);
      return withProgress(opts, function(hooks) {
         return runPublish(found.client, found.object, view, opts, hooks);
      });
   },

   /**
    * Uploads a .zip, .xpsm or .pxiproject to the object's project archives, in parts (resumable) from
    * 64 MB up when the server allows it. Options: { title (the file name when left out), notes, software
    * (default "PixInsight"), onProgress, isCancelled, onLog }. Returns the stored record, `{ stopped: true }`
    * when stopped (the next upload of the same file sends only the rest). Needs an admin key.
    */
   uploadProject: function(filePath, ref, options) {
      var opts = options || {};
      if (typeof File === "undefined" || !File.exists(filePath)) throw nebulisError("NOT_FOUND", "No file at " + filePath + ".", 0);
      if (!/\.(zip|xpsm|pxiproject)$/i.test(String(filePath))) {
         throw nebulisError("UNSUPPORTED_FILE_TYPE", "Project archives are .zip, .xpsm or .pxiproject files.", 0);
      }
      var found = this.lookup(ref);
      var name = fileBaseName(filePath);
      return withProgress(opts, function(hooks) {
         try {
            return found.client.uploadProjectArchive(found.object.id, filePath, opts.title || name,
                                                     { notes: opts.notes, software: opts.software, hooks: hooks });
         } catch (err) {
            throw uploadError(err);
         }
      });
   },

   /**
    * The object `ref` names: { id, catalogId, name, type, constellation, ra, dec, sizeArcmin, magnitude, aliases,
    * nicknames, primaryTelescopeId, telescopeIds, processingStatus, sessionCount, lastSessionDate }.
    */
   object: function(ref) {
      return objectSummary(this.lookup(ref).object);
   },

   /**
    * Frame Analysis of the object's nights, as the web app's Frame Analysis shows it. Per night: { date, measured,
    * total, graded, reference, frames }; per frame: { path, name, night, filter, timestamp, metrics, verdict,
    * review, kept, localPath }. `metrics` and `verdict` are null for a frame not measured yet (measuring is left
    * to the web app), `review` is the user's call ("keep", "reject" or null) and `kept` whether a stack takes it.
    * Options: { dates (all nights when left out), dest, onProgress({ done, total, night }), isCancelled() }, asked
    * between nights. Returns { object, folder, nights, stopped }.
    */
   analysis: function(ref, options) {
      var opts = options || {};
      var found = this.lookup(ref);
      var obj = found.object;
      var dates = (opts.dates && opts.dates.length > 0) ? opts.dates : this.nightsOf(found.client, obj);
      var folders = objectFolders(nebulisConfig, obj, opts.dest);
      var listed = found.client.listSubframes(obj.id, { dates: dates, filters: [], keptOnly: false });
      var byPath = {};
      for (var i = 0; i < listed.length; ++i) byPath[listed[i].path] = listed[i];
      var nights = [];
      var stopped = false;
      for (var d = 0; d < dates.length; ++d) {
         if (opts.isCancelled && opts.isCancelled()) { stopped = true; break; }
         if (opts.onProgress) {
            try { opts.onProgress({ done: d, total: dates.length, night: dates[d] }); } catch (e) { /* a broken hook does not stop the run */ }
         }
         var report = found.client.fetchFrameAnalysis(obj.id, dates[d]);
         nights.push(analysisNight(report, dates[d], byPath, folders.lights));
      }
      return { object: { id: obj.id, name: obj.name || obj.id }, folder: folders.workspace, nights: nights, stopped: stopped };
   },

   /**
    * Stores keep / reject decisions on raw frames, as the web app's Frame Analysis does: a stacking plan and a
    * download then follow them. `decisions` is [{ frame, keep }]: `frame` is a library path or the `localPath` a
    * download gave it (in any folder: a path ending in `[RIG_…/]lights/<night>/<filter>/<file>`), `keep` true (keep),
    * false (reject) or null (follow the grade again). Options: { dest }.
    * Returns { updated: [{ frame, path, keep }], unmatched: [{ frame, message }] }. Needs an admin key.
    */
   review: function(ref, decisions, options) {
      var opts = options || {};
      if (!Array.isArray(decisions) || decisions.length === 0) {
         throw nebulisError("BAD_ARGUMENT", "review() takes a list of { frame, keep }.", 0);
      }
      var found = this.lookup(ref);
      var obj = found.object;
      var folders = objectFolders(nebulisConfig, obj, opts.dest);
      var listed = found.client.listSubframes(obj.id, { dates: this.nightsOf(found.client, obj), filters: [], keptOnly: false });
      var matched = matchReviewFrames(decisions, listed, folders.lights, folders.workspace);
      var updated = [];
      var unmatched = matched.unmatched;
      for (var start = 0; start < matched.entries.length; start += REVIEW_BATCH_SIZE) {
         var batch = matched.entries.slice(start, start + REVIEW_BATCH_SIZE);
         var saved = found.client.saveFrameReviews(batch.map(function(e) { return { path: e.path, keep: e.keep }; }));
         var done = {};
         for (var u = 0; u < saved.updated.length; ++u) done[saved.updated[u]] = true;
         var failed = {};
         for (var f = 0; f < saved.failures.length; ++f) failed[saved.failures[f].path] = saved.failures[f].message;
         for (var b = 0; b < batch.length; ++b) {
            if (done[batch[b].path]) updated.push(batch[b]);
            else unmatched.push({ frame: batch[b].frame, message: failed[batch[b].path] || "The server did not save it." });
         }
      }
      return { updated: updated, unmatched: unmatched };
   },

   /**
    * The telescopes: { id, name, model, kind, color, archived, sessionCount, rig, usedFilters, opticalConfigs,
    * activeOpticalConfigId }. Never how Nebulis reaches them (address, share, user, password, paths).
    */
   telescopes: function() {
      var res = this.client().request("GET", "/api/v1/telescopes");
      if (!res.ok) throw apiFailure(res, "Failed to list the telescopes");
      return (Array.isArray(res.data) ? res.data : []).map(telescopeSummary);
   },

   /** The active observing site: { id, name, latitude, longitude, timezone, minAltitude, bortleClass, darkness }. */
   site: function() {
      var res = this.client().request("GET", "/api/v1/sites/active");
      if (!res.ok) throw apiFailure(res, "Failed to read the observing site");
      return siteSummary(res.data || {});
   },

   /**
    * The object's signal-to-noise per filter, as its Integration card shows it: { object, goal, filters: [{ filter,
    * snr, goal, hoursLeft, frames, measuredFrames, exposureSec, perHour }] }. Rejected frames are left out.
    */
   snr: function(ref) {
      var found = this.lookup(ref);
      var res = found.client.request("GET", "/api/v1/library/objects/" + encodeURIComponent(found.object.id) + "/integration/snr");
      if (!res.ok) throw apiFailure(res, "Failed to read the signal-to-noise");
      var data = res.data || {};
      return { object: { id: found.object.id, name: found.object.name || found.object.id },
               goal: typeof data.goal === "number" ? data.goal : null,
               filters: Array.isArray(data.filters) ? data.filters : [] };
   },

   /** Every night of the object, for a call that names none. */
   nightsOf: function(client, obj) {
      var sessions = client.fetchSessions(obj.id);
      var dates = [];
      for (var i = 0; i < sessions.length; ++i) {
         if (sessions[i].date && dates.indexOf(sessions[i].date) < 0) dates.push(sessions[i].date);
      }
      if (dates.length === 0) throw nebulisError("NO_NIGHTS", "The object has no night in the library.", 0);
      return dates;
   }
};

// Export for automated testing / headless environments
if (typeof module !== "undefined" && module.exports) {
   module.exports = {
      NEBULIS_VERSION: NEBULIS_VERSION,
      CONNECTOR_HELP: CONNECTOR_HELP,
      connectorHelpUrl: connectorHelpUrl,
      NebulisSettings: NebulisSettings,
      NebulisClient: NebulisClient,
      nebulisConfig: nebulisConfig,
      sessionFilterText: sessionFilterText,
      objectMatchesSearch: objectMatchesSearch,
      objectToolTip: objectToolTip,
      existingFolderOf: existingFolderOf,
      freeSpaceCommand: freeSpaceCommand,
      parseFreeSpace: parseFreeSpace,
      estimateDownload: estimateDownload,
      planNewNights: planNewNights,
      runNewNights: runNewNights,
      newNightsPlanText: newNightsPlanText,
      newNightsSummaryText: newNightsSummaryText,
      revealFolderCommand: revealFolderCommand,
      copyTextCommands: copyTextCommands,
      copyToClipboard: copyToClipboard,
      platformKind: platformKind,
      currentPlatform: currentPlatform,
      API_KEY_REJECTED: API_KEY_REJECTED,
      serverBaseUrl: serverBaseUrl,
      calibrationBundlesFor: calibrationBundlesFor,
      lightFits: lightFits,
      libraryFileEndpoint: libraryFileEndpoint,
      calibrationSetType: calibrationSetType,
      calibrationTypeLabel: calibrationTypeLabel,
      calibrationSetFilters: calibrationSetFilters,
      planFiltersOf: planFiltersOf,
      objectSummary: objectSummary,
      telescopeSummary: telescopeSummary,
      siteSummary: siteSummary,
      analysisNight: analysisNight,
      matchReviewFrames: matchReviewFrames,
      formatIntegration: formatIntegration,
      formatBytes: formatBytes,
      formatDuration: formatDuration,
      progressText: progressText,
      calibrationSetId: calibrationSetId,
      calibrationRowId: calibrationRowId,
      calibrationRowIdsOf: calibrationRowIdsOf,
      calibrationExposureText: calibrationExposureText,
      calibrationSetRows: calibrationSetRows,
      filtersOfSessions: filtersOfSessions,
      subframeLocalPath: subframeLocalPath,
      planSubframeFiles: planSubframeFiles,
      libraryLocalPath: libraryLocalPath,
      lightNeedsHeaderFix: lightNeedsHeaderFix,
      splitLinkable: splitLinkable,
      linkCommands: linkCommands,
      linkRootOf: linkRootOf,
      headEnds: headEnds,
      downloadedNights: downloadedNights,
      manifestNights: manifestNights,
      publishNightTicks: publishNightTicks,
      nightsWithoutSubframes: nightsWithoutSubframes,
      emptyNightsText: emptyNightsText,
      downloadSizeText: downloadSizeText,
      powershellEncoded: powershellEncoded,
      discoveryCommands: discoveryCommands,
      parseDiscoveryReplies: parseDiscoveryReplies,
      keepSelection: keepSelection,
      thumbnailCacheName: thumbnailCacheName,
      objectFolderName: objectFolderName,
      objectFolders: objectFolders,
      resolveObject: resolveObject,
      apiFailure: apiFailure,
      nebulisError: nebulisError,
      DownloadProgress: DownloadProgress,
      NebulisDownload: NebulisDownload,
      runDownload: runDownload,
      downloadManifest: downloadManifest,
      mergeManifest: mergeManifest,
      writeDownloadManifests: writeDownloadManifests,
      lightsSummaryText: lightsSummaryText,
      downloadSizeLine: downloadSizeLine,
      calibrationSummaryText: calibrationSummaryText,
      runPublish: runPublish,
      isLinearView: isLinearView,
      raDegrees: raDegrees,
      decDegrees: decDegrees,
      angularDistance: angularDistance,
      objectSkyPosition: objectSkyPosition,
      viewSkyPosition: viewSkyPosition,
      publishTargetCheck: publishTargetCheck,
      viewProcessHistory: viewProcessHistory,
      processHistoryText: processHistoryText,
      exportImageForUpload: exportImageForUpload,
      copyFileRange: copyFileRange,
      fileSha256: fileSha256,
      CHUNKED_UPLOAD_MIN_BYTES: CHUNKED_UPLOAD_MIN_BYTES,
      ADMIN_KEY_NEEDED: ADMIN_KEY_NEEDED,
      uploadError: uploadError,
      NebulisAPI: NebulisAPI
   };
}
