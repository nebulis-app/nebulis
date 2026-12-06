// ----------------------------------------------------------------------------
// Nebulis Astrophotography Connector for PixInsight
// ----------------------------------------------------------------------------
// File: NebulisConnector.js
// Description: Official PixInsight JavaScript Runtime (PJSR) connector for Nebulis.
//              Provides deep two-way integration between PixInsight and self-hosted
//              Nebulis observatories:
//              1. Catalog & Session Browser: Live search and inspection of imaged DSOs.
//              2. Calibration: the Master Darks, Flats, Bias and Flat-Darks that the
//                 Nebulis stacking plan matched to each group of lights.
//              3. WBPP Workspace Generator: Automated download and organization of
//                 light subframes and calibration masters ready for preprocessing.
//              4. Project & Icon Sync: Exporting active workspace process icons (.xpsm)
//                 and project archives directly to object processing directories.
//
// Compatibility: PixInsight >= 1.8.9 and PixInsight 1.9.x (macOS, Linux, Windows)
// Author: Nebulis Team
// License: MIT
// ----------------------------------------------------------------------------

#engine v8

#feature-id    NebulisConnector : Nebulis > Nebulis Connector
#feature-info  Nebulis Astrophotography Connector for PixInsight. Browse objects, download sessions, auto-match calibration frames (darks, flats, bias), and sync your PixInsight processing projects to Nebulis.

#include <pjsr/FrameStyle.jsh>
#include <pjsr/TextAlign.jsh>
#include <pjsr/StdIcon.jsh>
#include <pjsr/StdButton.jsh>
#include <pjsr/DataType.jsh>
#include <pjsr/UndoFlag.jsh>

var DT_Boolean = (typeof DataType_Boolean !== "undefined") ? DataType_Boolean : 0;
var DT_Int32 = (typeof DataType_Int32 !== "undefined") ? DataType_Int32 : 5;
var DT_Double = (typeof DataType_Double !== "undefined") ? DataType_Double : 10;
var DT_String = (typeof DataType_String !== "undefined") ? DataType_String : 13;
var DT_ByteArray = (typeof DataType_ByteArray !== "undefined") ? DataType_ByteArray : 14;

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
         var id = types[t] + "|" + (cal.scope || "") + "|" + cal.folderName + "|" + cal.key + "|" + (rig || "");
         if (seen[id]) continue;
         seen[id] = true;
         out.bundles.push({ type: types[t], name: cal.name, scope: cal.scope, folderName: cal.folderName, key: cal.key,
                            fileCount: cal.fileCount, bytes: cal.bytes, rig: rig });
      }
      // Several groups of one night and filter (another gain, another rig) can raise the same issue: say it once.
      var issues = Array.isArray(grp.issues) ? grp.issues : [];
      for (var i = 0; i < issues.length; ++i) {
         var text = grp.night + " / " + (grp.filter || "No filter") + ": " +
                    (CALIBRATION_ISSUES[issues[i].code] || String(issues[i].code).replace(/_/g, " "));
         if (seen["issue|" + issues[i].severity + "|" + text]) continue;
         seen["issue|" + issues[i].severity + "|" + text] = true;
         out.problems.push({ severity: issues[i].severity, text: text });
      }
   }
   return out;
}

/** Identifies a calibration set the same way in the plan and in the Calibration Library list. */
function calibrationSetId(cal) {
   return (cal.scope || "") + "::" + (cal.folderName || "") + "::" + (cal.key || "");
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

/** The web app's colors (src/index.css): night blue slate, amber accent. */
var NEBULIS_COLORS = {
   night: 0xff0f1524, nightCss: "#0f1524",
   amberCss: "#f59e0b",
   mistCss: "#e8edf4",
   slateCss: "#7b93b3"
};

/**
 * The main action buttons, as the web app's primary buttons: amber with night blue text. Kept to plain
 * properties, like the buttons PixInsight draws well: rounded corners, `border: none` or :hover rules
 * make its style paint the background as a dotted grid.
 */
/**
 * The height of a row made only of plain buttons. Without it the row is laid out shorter than PixInsight
 * draws the buttons, and a list stretching above runs over them.
 */
var NEBULIS_BUTTON_HEIGHT = 30;

var NEBULIS_PRIMARY_BUTTON = "font-weight: bold; font-size: 10pt; padding: 7px 28px; " +
   "background-color: " + NEBULIS_COLORS.amberCss + "; color: " + NEBULIS_COLORS.nightCss + ";";

/**
 * The server's favicon.svg made readable by Qt's SVG renderer, which PixInsight uses for Bitmap:
 * it takes an embedded picture only from `xlink:href`, not from the SVG 2 `href`.
 */
function svgForQt(svg) {
   var out = String(svg || "");
   if (out.indexOf("xmlns:xlink") < 0) out = out.replace("<svg ", "<svg xmlns:xlink=\"http://www.w3.org/1999/xlink\" ");
   return out.replace(/(<image\b[^>]*?)\shref=/g, "$1 xlink:href=");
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

/** The programs to try for a discovery, in order, on `platform` (PJSR's corePlatform). */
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
   var commands = discoveryCommands(typeof corePlatform !== "undefined" ? corePlatform : "");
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
   this.organizeSubfolders = true;
   this.fastDownloadMode = true; // Use ExternalProcess (curl/powershell) if available
   this.parallelDownloads = 2;   // Sub-frames fetched at once with curl (1 to 4)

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

            var org = Settings.read(SETTINGS_MODULE + "/OrganizeSubfolders", DT_Boolean);
            if (typeof org === "boolean") this.organizeSubfolders = org;

            var fast = Settings.read(SETTINGS_MODULE + "/FastDownloadMode", DT_Boolean);
            if (typeof fast === "boolean") this.fastDownloadMode = fast;

            var parallel = Settings.read(SETTINGS_MODULE + "/ParallelDownloads", DT_Int32);
            if (typeof parallel === "number" && parallel >= 1 && parallel <= 4) this.parallelDownloads = parallel;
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
            Settings.write(SETTINGS_MODULE + "/OrganizeSubfolders", DT_Boolean, this.organizeSubfolders);
            Settings.write(SETTINGS_MODULE + "/FastDownloadMode", DT_Boolean, this.fastDownloadMode);
            Settings.write(SETTINGS_MODULE + "/ParallelDownloads", DT_Int32, this.parallelDownloads);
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
    */
   this.parseApiText = function(rawText) {
      var parsed = null;
      try {
         parsed = JSON.parse(rawText);
      } catch (parseErr) {
         if (/^\s*</.test(rawText)) {
            return { ok: false, error: "This address answers with a web page, not the Nebulis API. In Settings, enter only " +
                                      "the server's address, like http://192.168.1.10:3002 (not the /plugins/pixinsight/ URL).", statusCode: 0 };
         }
         return { ok: false, error: "Unexpected response from server (not JSON): " + rawText.substring(0, 120), statusCode: 0 };
      }
      if (parsed && parsed.ok === true) {
         return { ok: true, data: parsed.data, statusCode: 200 };
      }
      var code = (parsed && parsed.error && parsed.error.code) ? parsed.error.code : "";
      var msg = (parsed && parsed.error && parsed.error.message) ? parsed.error.message : "API error";
      var isAuth = (code === "UNAUTHORIZED" || code === "AUTH_REQUIRED" || code === "NO_TOKEN" || code === "INVALID_TOKEN");
      return { ok: false, error: msg, code: code, statusCode: isAuth ? 401 : 400 };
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
         var curlArgs = ["-s", "-L", fullUrl, "-o", tmpFile];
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
               if (rawText.length > 0) return this.parseApiText(rawText);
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
   this.request = function(method, endpoint, body) {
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
               return { ok: false, error: parsedJson.error || ("API error (code " + statusCode + ")") };
            }
         }
         return { ok: true, data: parsedJson || responseText, raw: responseText };
      }

      var errMsg = (parsedJson && (parsedJson.error || parsedJson.message)) ||
                   ("HTTP error " + statusCode + " from " + fullUrl);
      return { ok: false, error: errMsg, statusCode: statusCode };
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
      if (!res.ok) throw new Error(res.error || "Failed to fetch objects");
      return Array.isArray(res.data) ? res.data : [];
   };

   this.fetchSessions = function(objectId) {
      var res = this.request("GET", "/api/v1/library/objects/" + encodeURIComponent(objectId) + "/sessions");
      if (!res.ok) throw new Error(res.error || "Failed to fetch sessions");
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
         var type = grp.type || grp.frameType || "calibration";
         var typeLabel = grp.typeLabel || (type.charAt(0).toUpperCase() + type.slice(1));
         var scope = grp.scope || null;
         var scopeLabel = grp.scopeLabel || (scope ? "Scope " + scope.slice(0, 8) : "Default Rig");
         var folderName = grp.folderName || "";

         if (grp.settingsGroups && Array.isArray(grp.settingsGroups) && grp.settingsGroups.length > 0) {
            for (var s = 0; s < grp.settingsGroups.length; ++s) {
               var sg = grp.settingsGroups[s];
               var exp = (sg.exposureSec !== undefined) ? sg.exposureSec : (sg.exposure || 0);
               var gain = (sg.gain !== undefined) ? sg.gain : null;
               var bin = sg.binning ? String(sg.binning) : "1";
               var temp = (sg.sensorTempC !== undefined) ? sg.sensorTempC : null;
               var files = sg.files || [];
               var firstFilter = (files.length > 0 && files[0].info && files[0].info.filterLabel) ? files[0].info.filterLabel : "";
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

               flatList.push({
                  frameType: type,
                  typeLabel: typeLabel,
                  scope: scope,
                  scopeLabel: scopeLabel,
                  folderName: folderName,
                  key: sg.key,
                  groupKey: (scope || "all") + "::" + folderName + "::" + sg.key,
                  name: typeLabel + " (" + scopeLabel + " - " + exp + "s, bin " + bin + ", gain " + (gain !== null ? gain : "any") + (temp !== null ? (", " + temp + "°C") : "") + ")",
                  exposure: exp,
                  exposureSec: exp,
                  gain: gain,
                  binning: bin,
                  sensorTempC: temp,
                  filter: firstFilter,
                  fileCount: sg.fileCount || files.length,
                  bytes: totalBytes,
                  files: files,
                  camera: scopeLabel,
                  linkedObject: linkedStr,
                  attachments: attachments,
                  isExpired: sg.isExpired || false
               });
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

   this.requestCalibrationDownloadLink = function(scope, folderName, key) {
      var body = {
         scope: (scope !== undefined && scope !== null) ? String(scope) : null,
         folderName: String(folderName || ""),
         key: String(key || "")
      };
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
    * archive. Streams the file through curl as multipart, so a multi-GB project never has to fit
    * in PixInsight's memory. Requires an admin key (same rule as the web upload).
    */
   this.uploadProjectArchive = function(objectId, filePath, title) {
      return this.uploadFile("/api/v1/library/objects/" + encodeURIComponent(objectId) + "/project-archives",
                             "archive", filePath, { software: "PixInsight", title: title || "" });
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
      if (!res.ok) {
         var err = new Error(res.error);
         err.code = res.code;
         throw err;
      }
      return res.data;
   };

   /** Which nights one picture draws on, when there are several (the web app's "combine nights"). Returns the run id. */
   this.createProcessingRun = function(objectId, dates, title) {
      var res = this.request("POST", "/api/v1/library/objects/" + encodeURIComponent(objectId) + "/processing-runs",
                             { dates: dates, title: title || "", software: "PixInsight" });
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
   this.uploadProcessedImage = function(objectId, date, filePath, title, runId) {
      var endpoint = date
         ? "/api/v1/library/objects/" + encodeURIComponent(objectId) + "/sessions/" + encodeURIComponent(date) + "/processed-images"
         : "/api/v1/library/objects/" + encodeURIComponent(objectId) + "/processed-images";
      return this.uploadFile(endpoint, "image", filePath, { title: title || "", runId: runId || "" });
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
   this.fetchStackingPlan = function(objectId, dates, includeNotKept) {
      var res = this.request("POST", "/api/v1/library/objects/" + encodeURIComponent(objectId) + "/stacking-export/plan",
                             { dates: dates, includeNotKept: !!includeNotKept });
      if (!res.ok) throw new Error(res.error || "The server could not match calibration frames");
      return res.data;
   };

   /**
    * The raw sub-frames of `pick` ({ dates, filters, keptOnly }) as a list of
    * { path, name, night, filter, size, rig? }, to fetch one at a time with `downloadLibraryFile`.
    * `rig` is the file's rig folder (e.g. RIG_Askar-91F), only when the object has several rigs.
    */
   this.listSubframes = function(objectId, pick) {
      var res = this.request("POST", "/api/v1/library/download/objects/" + encodeURIComponent(objectId) + "/subframes/list",
                             this.subframesBody(pick, true));
      if (!res.ok) throw new Error(res.error || "The server could not list the sub-frames");
      // Files Nebulis still lists but no longer finds on disk (a linked folder not rescanned since they went).
      this.lastMissing = Array.isArray(res.data.missing) ? res.data.missing : [];
      return Array.isArray(res.data.files) ? res.data.files : [];
   };

   /**
    * Fetches one library file to `targetPath`, through `<targetPath>.part` so a cut transfer never
    * leaves a short file under the real name. With curl, a `.part` left by an earlier attempt is
    * resumed (the server answers Range requests). Throws unless the file ends up `expectedSize` long.
    * `onProgress(bytes)`, when given, gets the size of the part file while it grows.
    */
   this.downloadLibraryFile = function(libPath, targetPath, expectedSize, onProgress) {
      var t = this.startLibraryFile(libPath, targetPath, expectedSize);
      if (t === null) {
         // No curl: PixInsight's own transfer, from the start (it cannot resume).
         var partPath = targetPath + ".part";
         this.downloadFileToDisk("/api/v1/library/file?path=" + encodeURIComponent(libPath), partPath, onProgress);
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
   this.startLibraryFile = function(libPath, targetPath, expectedSize) {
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

      var endpoint = "/api/v1/library/file?path=" + encodeURIComponent(libPath);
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

// ----------------------------------------------------------------------------

/** Picks one of several servers that answered a discovery (Find in Settings). `choice` is its index. */
var NebulisServerPickDialog = (typeof Dialog !== "undefined")
   ? class NebulisServerPickDialog extends Dialog {
        constructor(servers) {
           super();
           var self = this;
           this.windowTitle = "Nebulis servers on this network";
           this.choice = 0;

           var info = new Label(this);
           info.text = "Several Nebulis servers answered. Pick the one to connect to:";

           this.list = new TreeBox(this);
           this.list.headerVisible = true;
           this.list.numberOfColumns = 2;
           this.list.setHeaderText(0, "Server");
           this.list.setHeaderText(1, "Address");
           this.list.rootDecoration = false;
           this.list.setScaledMinSize(420, 140);
           for (var i = 0; i < servers.length; ++i) {
              var node = new TreeBoxNode(this.list);
              node.setText(0, servers[i].name);
              node.setText(1, servers[i].url);
              node.index = i;
           }
           this.list.onNodeDoubleClicked = function() {
              self.useCurrent();
           };

           var ok = new PushButton(this);
           ok.text = "Use this server";
           ok.styleSheet = NEBULIS_PRIMARY_BUTTON;
           ok.onClick = function() {
              self.useCurrent();
           };
           var cancel = new PushButton(this);
           cancel.text = "Cancel";
           cancel.onClick = function() {
              self.cancel();
           };
           var buttons = new HorizontalSizer;
           buttons.spacing = 6;
           buttons.addStretch();
           buttons.add(ok);
           buttons.add(cancel);

           this.sizer = new VerticalSizer;
           this.sizer.margin = 8;
           this.sizer.spacing = 6;
           this.sizer.add(info);
           this.sizer.add(this.list, 100);
           this.sizer.add(buttons);
        }

        useCurrent() {
           var node = this.list.currentNode;
           if (!node) return;
           this.choice = node.index;
           this.ok();
        }
     }
   : function NebulisServerPickDialogMock() {};

/**
 * Dedicated sub-window for Nebulis configuration and preferences.
 * Callable from traditional PixInsight icons (toolbar gear / preferences button).
 *
 * @param {NebulisClient} client - Active API client instance.
 * @constructor
 * @extends {Dialog}
 */
var NebulisSettingsDialog = (typeof Dialog !== "undefined")
   ? class NebulisSettingsDialog extends Dialog {
        constructor(client) {
           super();
           this.restyle();

           var self = this;
           this.client = client;

           this.windowTitle = "Nebulis Settings & Connection";
           this.userResizable = true;
           this.setScaledMinSize(660, 520);

           // The main window's header band: night blue, amber title, slate subtitle.
           var header = new Control(this);
           header.backgroundColor = NEBULIS_COLORS.night;
           header.styleSheet = "QWidget { background-color: " + NEBULIS_COLORS.nightCss + "; }";

           var titleLabel = new Label(header);
           titleLabel.useRichText = true;
           titleLabel.text = "<b>Nebulis</b> <span style='color: " + NEBULIS_COLORS.mistCss + ";'>Settings</span>";
           titleLabel.styleSheet = "font-size: 13pt; color: " + NEBULIS_COLORS.amberCss + ";";

           var subLabel = new Label(header);
           subLabel.text = "Server connection, download folders and download preferences.";
           subLabel.styleSheet = "font-size: 9pt; color: " + NEBULIS_COLORS.slateCss + ";";

           var headerSizer = new VerticalSizer;
           headerSizer.margin = 10;
           headerSizer.spacing = 2;
           headerSizer.add(titleLabel);
           headerSizer.add(subLabel);
           header.sizer = headerSizer;

           // 1. Connection GroupBox
           var connGroup = new GroupBox(this);
           connGroup.title = "Server Connection && Authentication";

           var serverLabel = new Label(this);
           serverLabel.text = "Server URL:";
           serverLabel.textAlignment = TextAlign_Right | TextAlign_VertCenter;

           this.serverUrlEdit = new Edit(this);
           this.serverUrlEdit.text = nebulisConfig.serverUrl;
           this.serverUrlEdit.toolTip = "URL of your Nebulis observatory server (e.g. http://localhost:3002)";

           this.findServerButton = new PushButton(this);
           this.findServerButton.text = "Find";
           this.findServerButton.toolTip = "Look for Nebulis servers on this network and fill in the address";
           this.findServerButton.onClick = function() {
              self.findServer();
           };

           var apiKeyLabel = new Label(this);
           apiKeyLabel.text = "Nebulis API Key:";
           apiKeyLabel.textAlignment = TextAlign_Right | TextAlign_VertCenter;

           this.apiKeyEdit = new Edit(this);
           this.apiKeyEdit.text = nebulisConfig.apiKey;
           this.apiKeyEdit.toolTip = "Your Nebulis API key (from Settings > API keys in Nebulis)";

           var apiHelpLabel = new Label(this);
           apiHelpLabel.useRichText = true;
           apiHelpLabel.text = "<small style='color: #888;'>Create an API key in Nebulis: <b>Settings &gt; API keys</b> " +
                               "(an admin's key can also upload and publish; a viewer's key is read-only)</small>";

           this.testConnButton = new PushButton(this);
           this.testConnButton.text = "Test Connection";
           this.testConnButton.onClick = function() {
              self.testConnection();
           };

           this.connStatusLabel = new Label(this);
           this.connStatusLabel.text = "Status: Not tested";

           var serverRow = new HorizontalSizer;
           serverRow.spacing = 6;
           serverRow.add(serverLabel);
           serverRow.add(this.serverUrlEdit, 100);
           serverRow.add(this.findServerButton);

           var apiRow = new HorizontalSizer;
           apiRow.spacing = 6;
           apiRow.add(apiKeyLabel);
           apiRow.add(this.apiKeyEdit, 100);

           var testRow = new HorizontalSizer;
           testRow.spacing = 8;
           testRow.add(this.testConnButton);
           testRow.add(this.connStatusLabel, 100);

           var connSizer = new VerticalSizer;
           connSizer.margin = 8;
           connSizer.spacing = 6;
           connSizer.add(serverRow);
           connSizer.add(apiRow);
           connSizer.add(apiHelpLabel);
           connSizer.add(testRow);
           connGroup.sizer = connSizer;

           // 2. Default Save Directories GroupBox (Download directory stays here!)
           var dirGroup = new GroupBox(this);
           dirGroup.title = "Local Download && Storage Directories";

           var mainDirLabel = new Label(this);
           mainDirLabel.text = "Download Directory / Projects Root:";

           this.mainDirEdit = new Edit(this);
           this.mainDirEdit.text = nebulisConfig.downloadDir;
           this.mainDirEdit.toolTip = "Base directory where downloaded target folders (lights and projects) will be stored";

           this.browseMainDirButton = new PushButton(this);
           this.browseMainDirButton.text = "Browse...";
           this.browseMainDirButton.onClick = function() {
              var gfd = new GetDirectoryDialog;
              gfd.caption = "Select Download Directory / Projects Root";
              gfd.initialPath = self.mainDirEdit.text;
              if (gfd.execute()) {
                 self.mainDirEdit.text = gfd.directory;
              }
           };

           var mainDirRow = new HorizontalSizer;
           mainDirRow.spacing = 6;
           mainDirRow.add(this.mainDirEdit, 100);
           mainDirRow.add(this.browseMainDirButton);

           this.useDedicatedCalCheck = new CheckBox(this);
           this.useDedicatedCalCheck.text = "Save calibrations in a dedicated shared folder (instead of inside object folder)";
           this.useDedicatedCalCheck.checked = nebulisConfig.useDedicatedCalibrationsDir;
           this.useDedicatedCalCheck.onCheck = function(checked) {
              self.calDirEdit.enabled = checked;
              self.browseCalDirButton.enabled = checked;
           };

           var calDirLabel = new Label(this);
           calDirLabel.text = "Dedicated Calibration Directory (Master Darks, Flats, Bias):";

           this.calDirEdit = new Edit(this);
           this.calDirEdit.text = nebulisConfig.calibrationsDir;
           this.calDirEdit.enabled = nebulisConfig.useDedicatedCalibrationsDir;

           this.browseCalDirButton = new PushButton(this);
           this.browseCalDirButton.text = "Browse...";
           this.browseCalDirButton.enabled = nebulisConfig.useDedicatedCalibrationsDir;
           this.browseCalDirButton.onClick = function() {
              var gfd = new GetDirectoryDialog;
              gfd.caption = "Select Dedicated Calibration Directory";
              gfd.initialPath = self.calDirEdit.text;
              if (gfd.execute()) {
                 self.calDirEdit.text = gfd.directory;
              }
           };

           var calDirRow = new HorizontalSizer;
           calDirRow.spacing = 6;
           calDirRow.add(this.calDirEdit, 100);
           calDirRow.add(this.browseCalDirButton);

           var subfoldersLabel = new Label(this);
           subfoldersLabel.text = "Subfolder Names (inside Object folder):";

           var lightsSubLabel = new Label(this);
           lightsSubLabel.text = "Lights:";
           this.lightsSubEdit = new Edit(this);
           this.lightsSubEdit.text = nebulisConfig.lightsSubfolder;
           this.lightsSubEdit.minWidth = 70;

           var calSubLabel = new Label(this);
           calSubLabel.text = "Calibrations:";
           this.calSubEdit = new Edit(this);
           this.calSubEdit.text = nebulisConfig.calibrationsSubfolder;
           this.calSubEdit.minWidth = 80;

           var projSubLabel = new Label(this);
           projSubLabel.text = "Project:";
           this.projSubEdit = new Edit(this);
           this.projSubEdit.text = nebulisConfig.projectSubfolder;
           this.projSubEdit.minWidth = 100;

           var subfoldersRow = new HorizontalSizer;
           subfoldersRow.spacing = 6;
           subfoldersRow.add(lightsSubLabel);
           subfoldersRow.add(this.lightsSubEdit);
           subfoldersRow.addSpacing(8);
           subfoldersRow.add(calSubLabel);
           subfoldersRow.add(this.calSubEdit);
           subfoldersRow.addSpacing(8);
           subfoldersRow.add(projSubLabel);
           subfoldersRow.add(this.projSubEdit);
           subfoldersRow.addStretch();

           var dirSizer = new VerticalSizer;
           dirSizer.margin = 8;
           dirSizer.spacing = 6;
           dirSizer.add(mainDirLabel);
           dirSizer.add(mainDirRow);
           dirSizer.add(this.useDedicatedCalCheck);
           dirSizer.add(calDirLabel);
           dirSizer.add(calDirRow);
           dirSizer.add(subfoldersLabel);
           dirSizer.add(subfoldersRow);
           dirGroup.sizer = dirSizer;

           // 3. Download Options
           var calOptionsGroup = new GroupBox(this);
           calOptionsGroup.title = "Preferences && Download Acceleration";

           this.fastDownloadCheck = new CheckBox(this);
           this.fastDownloadCheck.text = "Enable Fast Download Acceleration (curl via ExternalProcess)";
           this.fastDownloadCheck.checked = nebulisConfig.fastDownloadMode;
           this.fastDownloadCheck.onCheck = function(checked) {
              self.parallelSpin.enabled = checked;
           };

           // Several sub-frames at once fill a wired link or a fast NAS better; each still resumes.
           var parallelLabel = new Label(this);
           parallelLabel.text = "Sub-frames downloaded at once:";
           parallelLabel.textAlignment = TextAlign_Left | TextAlign_VertCenter;
           this.parallelSpin = new SpinBox(this);
           this.parallelSpin.minValue = 1;
           this.parallelSpin.maxValue = 4;
           this.parallelSpin.value = nebulisConfig.parallelDownloads || 2;
           this.parallelSpin.enabled = nebulisConfig.fastDownloadMode;
           this.parallelSpin.toolTip = "1 to 4. More helps on a wired network or a fast NAS; on Wi-Fi, 1 or 2 is enough. " +
                                       "Needs the fast download (curl).";
           var parallelRow = new HorizontalSizer;
           parallelRow.spacing = 6;
           parallelRow.add(parallelLabel);
           parallelRow.add(this.parallelSpin);
           parallelRow.addStretch();

           var calOptSizer = new VerticalSizer;
           calOptSizer.margin = 8;
           calOptSizer.spacing = 6;
           calOptSizer.add(this.fastDownloadCheck);
           calOptSizer.add(parallelRow);
           calOptionsGroup.sizer = calOptSizer;

           // Bottom Buttons (Save / Cancel)
           this.saveButton = new PushButton(this);
           this.saveButton.text = "Save Settings";
           this.saveButton.styleSheet = NEBULIS_PRIMARY_BUTTON;
           this.saveButton.onClick = function() {
              self.saveSettings();
           };

           this.cancelButton = new PushButton(this);
           this.cancelButton.text = "Cancel";
           this.cancelButton.onClick = function() {
              self.cancel();
           };

           var btnSizer = new HorizontalSizer;
           btnSizer.spacing = 8;
           btnSizer.addStretch();
           btnSizer.add(this.cancelButton);
           btnSizer.add(this.saveButton);

           var mainSizer = new VerticalSizer;
           mainSizer.margin = 8;
           mainSizer.spacing = 8;
           mainSizer.add(header);
           mainSizer.add(connGroup);
           mainSizer.add(dirGroup);
           mainSizer.add(calOptionsGroup);
           mainSizer.add(btnSizer);
           this.sizer = mainSizer;

           this.findServer = function() {
              this.connStatusLabel.text = "Status: Looking for Nebulis servers on this network...";
              this.findServerButton.enabled = false;
              processUIMessages();
              var found = discoverNebulisServers();
              this.findServerButton.enabled = true;
              if (!found.ran) {
                 this.connStatusLabel.text = "Status: Not tested";
                 (new MessageBox("Could not search the network from here (it needs PowerShell, Perl or Python 3).\n\n" +
                                 "Type the server's address instead, like http://192.168.1.10:3002.",
                                 "Nebulis", StdIcon_Warning, StdButton_Ok)).execute();
                 return;
              }
              if (found.servers.length === 0) {
                 this.connStatusLabel.text = "Status: No server answered";
                 (new MessageBox("No Nebulis server answered on this network.\n\nCheck that it is running, and that UDP port " +
                                 NEBULIS_DISCOVERY_PORT + " reaches it (in Docker, publish " + NEBULIS_DISCOVERY_PORT + "/udp). " +
                                 "You can still type the address.", "Nebulis", StdIcon_Warning, StdButton_Ok)).execute();
                 return;
              }
              var pick = found.servers[0];
              if (found.servers.length > 1) {
                 var chooser = new NebulisServerPickDialog(found.servers);
                 if (!chooser.execute()) {
                    this.connStatusLabel.text = "Status: Not tested";
                    return;
                 }
                 pick = found.servers[chooser.choice];
              }
              this.serverUrlEdit.text = pick.url;
              this.connStatusLabel.text = "Status: Found " + pick.name + ". Test the connection to check the API key.";
           };

           this.testConnection = function() {
              this.connStatusLabel.text = "Status: Testing connection...";
              processUIMessages();
              this.client.config.serverUrl = this.serverUrlEdit.text.trim();
              this.client.config.apiKey = this.apiKeyEdit.text.trim();
              var res = this.client.testConnection();
              if (res.ok) {
                 this.connStatusLabel.text = "Status: OK! Successfully connected to Nebulis.";
                 this.connStatusLabel.styleSheet = "color: green;";
              } else {
                 if (res.statusCode === 401) {
                    this.connStatusLabel.text = "Status: API Key required or invalid (Settings > Account > API Key)";
                 } else {
                    this.connStatusLabel.text = "Status: Failed: " + res.message;
                 }
                 this.connStatusLabel.styleSheet = "color: red;";
              }
           };

           this.saveSettings = function() {
              nebulisConfig.serverUrl = this.serverUrlEdit.text.trim();
              nebulisConfig.apiKey = this.apiKeyEdit.text.trim();
              nebulisConfig.downloadDir = this.mainDirEdit.text.trim();
              nebulisConfig.useDedicatedCalibrationsDir = this.useDedicatedCalCheck.checked;
              nebulisConfig.calibrationsDir = this.calDirEdit.text.trim();
              nebulisConfig.lightsSubfolder = this.lightsSubEdit.text.trim() || "lights";
              nebulisConfig.calibrationsSubfolder = this.calSubEdit.text.trim() || "calibrations";
              nebulisConfig.projectSubfolder = this.projSubEdit.text.trim() || "processing_project";

              nebulisConfig.fastDownloadMode = this.fastDownloadCheck.checked;
              nebulisConfig.parallelDownloads = Math.max(1, Math.min(4, Math.round(this.parallelSpin.value)));

              nebulisConfig.save();

              this.client.config.serverUrl = nebulisConfig.serverUrl;
              this.client.config.apiKey = nebulisConfig.apiKey;

              this.ok();
           };
        }
     }
   : function NebulisSettingsDialogMock() {};

// ----------------------------------------------------------------------------
// PixInsight Main User Interface Dialog
// ----------------------------------------------------------------------------

/**
 * The download progress bar: a filled track in Nebulis amber with the progress text on it
 * (PJSR has no progress bar control). Hidden while nothing downloads.
 */
var NebulisProgressBar = (typeof Control !== "undefined")
   ? class NebulisProgressBar extends Control {
        constructor(parent) {
           super(parent);
           var self = this;
           this.fraction = 0;
           this.label = "";
           this.setScaledMinHeight(22);
           this.setScaledMaxHeight(22);

           this.onPaint = function(x0, y0, x1, y1) {
              try {
                 var g = new Graphics(this);
                 var w = self.width;
                 var h = self.height;
                 g.fillRect(0, 0, w, h, new Brush(0xff1e293b));
                 var filled = Math.round((w - 2) * self.fraction);
                 if (filled > 0) g.fillRect(1, 1, 1 + filled, h - 1, new Brush(0xfff59e0b));
                 g.pen = new Pen(0xff334155, 1);
                 g.drawRect(0, 0, w - 1, h - 1);
                 g.pen = new Pen(0xffe8edf4, 1);
                 g.font = new Font("sans-serif", 8);
                 g.drawTextRect(new Rect(4, 0, w - 4, h), self.label, TextAlign_Center);
                 g.end();
              } catch (err) {}
           };
        }

        setProgress(fraction, label) {
           this.fraction = fraction;
           this.label = label;
           this.repaint();
        }
     }
   : function NebulisProgressBarMock() {};

/**
 * Custom PJSR Control that renders a preview bitmap for DSO objects.
 * Maintains aspect ratio and centers image against a styled dark canvas.
 *
 * @param {Control} parent - Parent GUI control.
 * @constructor
 * @extends {Control}
 */
var DSOThumbnailControl = (typeof Control !== "undefined")
   ? class DSOThumbnailControl extends Control {
        constructor(parent) {
           super(parent);
           var self = this;
           this.bitmap = null;
           this.boxColor = 0xff182234; // Deep space slate-blue
           this.borderColor = 0xff334155;
           this.setScaledMinSize(150, 140);
           this.setScaledMaxSize(170, 160);

           this.onPaint = function(x0, y0, x1, y1) {
              try {
                 var g = new Graphics(this);
                 g.fillRect(x0, y0, x1, y1, new Brush(self.boxColor));
                 g.pen = new Pen(self.borderColor, 1);
                 g.drawRect(0, 0, self.width - 1, self.height - 1);

                 if (self.bitmap && !self.bitmap.isNull && self.bitmap.width > 0 && self.bitmap.height > 0) {
                    var scale = Math.min((self.width - 6) / self.bitmap.width, (self.height - 6) / self.bitmap.height);
                    var sw = Math.round(self.bitmap.width * scale);
                    var sh = Math.round(self.bitmap.height * scale);
                    var left = Math.round((self.width - sw) / 2);
                    var top = Math.round((self.height - sh) / 2);
                    g.drawScaledBitmap(left, top, left + sw, top + sh, self.bitmap);
                 } else {
                    g.pen = new Pen(0xff64748b, 1);
                    g.font = new Font("sans-serif", 8);
                    var msg = "No DSO Preview";
                    var tw = g.font.width(msg);
                    g.drawText(Math.round((self.width - tw) / 2), Math.round(self.height / 2 + 4), msg);
                 }
                 g.end();
              } catch (err) {}
           };
        }

        setBitmap(bmp) {
           this.bitmap = (bmp instanceof Bitmap && !bmp.isNull) ? bmp : null;
           this.repaint();
        }

        loadFromFile(filePath) {
           try {
              if (typeof File !== "undefined" && File.exists(filePath)) {
                 var bmp = new Bitmap(filePath);
                 if (bmp && !bmp.isNull) {
                    this.setBitmap(bmp);
                    return true;
                 }
              }
           } catch (e) {}
           this.setBitmap(null);
           return false;
        }
     }
   : function DSOThumbnailControlMock() {};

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
 * Main PJSR GUI Dialog window for the Nebulis Connector.
 *
 * Provides a tabbed interface with:
 * 1. Object & Session Browser: Filtering, session inspection, and calibration matching.
 * 2. Project Sync: Process icon (.xpsm) export, file upload, and project archive inspection.
 * 3. Settings & Connection: Server URL, API key and download destination.
 *
 * @param {NebulisClient} client - Configured API client instance.
 * @constructor
 * @extends {Dialog}
 */
var NebulisDialog = (typeof Dialog !== "undefined")
   ? class NebulisDialog extends Dialog {
        constructor(client) {
           super();
           this.restyle();

           var self = this;
           this.client = client;

   this.allObjects = [];
   this.filteredObjects = [];
   this.selectedObject = null;
   this.currentSessions = [];
   this.matchedCalibrations = null;
   this.allCalibrations = [];

   this.windowTitle = "Nebulis Connector";
   this.userResizable = true;
   this.setScaledMinSize(920, 680);

   // Title & Branding Bar with Settings Tool Button
   // Header in the Nebulis colors: night blue band, amber accent, the app's "N" icon.
   this.headerControl = new Control(this);
   this.headerControl.backgroundColor = NEBULIS_COLORS.night;
   this.headerControl.styleSheet = "QWidget { background-color: " + NEBULIS_COLORS.nightCss + "; }";

   this.titleLabel = new Label(this.headerControl);
   this.titleLabel.useRichText = true;
   this.titleLabel.text = "<b>Nebulis</b> <span style='color: " + NEBULIS_COLORS.mistCss + ";'>Astrophotography Library</span> &nbsp;" +
                          "<span style='font-size: 8.5pt; font-weight: bold; background-color: " + NEBULIS_COLORS.amberCss +
                          "; color: " + NEBULIS_COLORS.nightCss + ";'>&nbsp;v" + NEBULIS_VERSION + "&nbsp;</span>";
   this.titleLabel.styleSheet = "font-size: 14pt; color: " + NEBULIS_COLORS.amberCss + ";";

   this.subTitleLabel = new Label(this.headerControl);
   this.subTitleLabel.text = "Seamless workspace and calibration sync for PixInsight";
   this.subTitleLabel.styleSheet = "font-size: 9pt; color: " + NEBULIS_COLORS.slateCss + ";";

   var titleLeftSizer = new VerticalSizer;
   titleLeftSizer.addStretch();
   titleLeftSizer.add(this.titleLabel);
   titleLeftSizer.addSpacing(2);
   titleLeftSizer.add(this.subTitleLabel);
   titleLeftSizer.addStretch();

   this.settingsToolButton = new ToolButton(this.headerControl);
   this.settingsToolButton.text = "⚙ Settings";
   this.settingsToolButton.styleSheet = "color: " + NEBULIS_COLORS.mistCss + ";";
   this.settingsToolButton.toolTip = "Configure Nebulis Server Connection and Local Download Directories";
   this.settingsToolButton.onClick = function() {
      self.openSettingsDialog();
   };

   // The app's icon, from the server's favicon (public). Falls back to the older logo, then to none.
   this.logoControl = new DSOThumbnailControl(this.headerControl);
   this.logoControl.boxColor = NEBULIS_COLORS.night;
   this.logoControl.borderColor = NEBULIS_COLORS.night;
   this.logoControl.setScaledFixedSize(48, 48);
   this.logoControl.visible = false;
   this.loadLogo = function() {
      var tmpDir = (typeof File !== "undefined" && File.systemTempDirectory) ? File.systemTempDirectory : "/tmp";
      try {
         // PixInsight draws SVG through Qt, which reads an embedded picture only from `xlink:href`.
         var svgPath = tmpDir + "/neb_icon_" + NEBULIS_VERSION + ".svg";
         if (!File.exists(svgPath)) {
            var rawPath = tmpDir + "/neb_favicon_download.svg";
            self.client.downloadFileToDisk("/favicon.svg", rawPath, null);
            var text = File.readTextFile(rawPath);
            File.remove(rawPath);
            var out = new File;
            out.createForWriting(svgPath);
            out.outText(svgForQt(text));
            out.close();
         }
         if (self.logoControl.loadFromFile(svgPath)) {
            self.logoControl.visible = true;
            return;
         }
      } catch (e) { /* try the older logo */ }
      try {
         var pngPath = tmpDir + "/neb_logo_64.png";
         if (!File.exists(pngPath)) self.client.downloadFileToDisk("/nebulis-64.png", pngPath, null);
         self.logoControl.visible = self.logoControl.loadFromFile(pngPath);
      } catch (e2) {
         self.logoControl.visible = false;
      }
   };

   var headerSizer = new HorizontalSizer;
   headerSizer.margin = 10;
   headerSizer.spacing = 12;
   headerSizer.add(this.logoControl);
   headerSizer.add(titleLeftSizer, 100);
   headerSizer.add(this.settingsToolButton);
   this.headerControl.sizer = headerSizer;

   // ==========================================
   // TAB 1: Library Download (Lights & Sessions)
   // ==========================================
   var browseControl = new Control(this);

   // Search bar
   this.searchEdit = new Edit(this);
   this.searchEdit.minWidth = 240;
   this.searchEdit.setScaledMinSize(240, 24);
   this.searchEdit.toolTip = "Filter objects by name, catalog number or alias (e.g. M42, NGC 6888, Crescent, IC 1805)";
   this.searchEdit.onTextUpdated = function() {
      self.filterObjectList();
   };

   this.searchLabel = new Label(this);
   this.searchLabel.text = "Search:";
   this.searchLabel.textAlignment = TextAlign_Right | TextAlign_VertCenter;

   this.refreshButton = new PushButton(this);
   this.refreshButton.text = "Refresh";
   this.refreshButton.toolTip = "Reload objects from Nebulis server";
   this.refreshButton.onClick = function() {
      self.loadLibraryData();
   };

   var searchSizer = new HorizontalSizer;
   searchSizer.spacing = 8;
   searchSizer.add(this.searchLabel);
   searchSizer.add(this.searchEdit, 100);
   searchSizer.add(this.refreshButton);

   // Objects TreeBox
   this.objectTree = new TreeBox(this);
   this.objectTree.headerVisible = true;
   this.objectTree.numberOfColumns = 5;
   this.objectTree.setHeaderText(0, "Object Name");
   this.objectTree.setHeaderText(1, "Constellation");
   this.objectTree.setHeaderText(2, "Type");
   this.objectTree.setHeaderText(3, "Sessions");
   this.objectTree.setHeaderText(4, "Total Integration");
   this.objectTree.setScaledMinSize(580, 220);

   this.objectTree.onCurrentNodeUpdated = function() {
      var node = self.objectTree.currentNode;
      if (!node) return;
      var objId = node.text(0);
      self.onObjectSelected(objId);
   };

   // Target Details & Preview Group
   this.detailGroupBox = new GroupBox(this);
   this.detailGroupBox.title = "Target Object Details && Preview";

   this.dsoThumbnail = new DSOThumbnailControl(this);

   this.infoBox = new Label(this);
   this.infoBox.wordWrapping = true;
   this.infoBox.useRichText = true;
   this.infoBox.text = "Select an object to inspect details.";
   this.infoBox.margin = 4;

   var detailInnerSizer = new HorizontalSizer;
   detailInnerSizer.spacing = 8;
   detailInnerSizer.margin = 4;
   detailInnerSizer.add(this.dsoThumbnail);
   detailInnerSizer.add(this.infoBox, 100);
   this.detailGroupBox.sizer = detailInnerSizer;

   // Sessions Tree
   this.sessionsTree = new TreeBox(this);
   this.sessionsTree.headerVisible = true;
   this.sessionsTree.numberOfColumns = 4;
   this.sessionsTree.setHeaderText(0, "Session Date");
   this.sessionsTree.setHeaderText(1, "Filter & Exposure");
   this.sessionsTree.setHeaderText(2, "Subframes");
   this.sessionsTree.setHeaderText(3, "Camera / Telescope");
   this.sessionsTree.setScaledMinSize(480, 120);
   this.sessionsTree.toolTip = "Tick the nights to download";
   // Ticking a night changes the filters on offer.
   this.sessionsTree.onNodeUpdated = function() {
      self.refreshFilterChoices();
   };

   // Filters of the ticked nights
   this.filterTree = new TreeBox(this);
   this.filterTree.headerVisible = true;
   this.filterTree.numberOfColumns = 1;
   this.filterTree.setHeaderText(0, "Filters");
   this.filterTree.rootDecoration = false;
   this.filterTree.setScaledMinSize(160, 80);
   this.filterTree.toolTip = "Tick the filters to download";

   this.keptOnlyCheck = new CheckBox(this);
   this.keptOnlyCheck.text = "Kept sub-frames only";
   this.keptOnlyCheck.checked = true;
   this.keptOnlyCheck.toolTip = "Leave out the sub-frames rejected in Nebulis (your own reject, or graded bad by Frame Analysis). " +
                                "Frames not measured yet are kept.";
   // What counts as downloaded depends on it: the rejected frames are in the list or not.
   this.keptOnlyCheck.onCheck = function() {
      self.markDownloadedNights(false);
   };

   this.zipCheck = new CheckBox(this);
   this.zipCheck.text = "As one zip (built on the server)";
   this.zipCheck.checked = false;
   this.zipCheck.toolTip = "Download one zip and unpack it, as before. Off: one file at a time, skipping the files " +
                           "already in the lights folder and resuming a cut transfer.";

   this.calibrationCheck = new CheckBox(this);
   this.calibrationCheck.text = "With matching darks, flats and bias";
   this.calibrationCheck.checked = nebulisConfig.autoMatchCalibrations !== false;
   this.calibrationCheck.toolTip = "Also download the calibration sets Nebulis matches to these lights (the same choice as " +
                                   "Export for stacking in the web app), into the calibrations folder.";
   this.calibrationCheck.onCheck = function(checked) {
      nebulisConfig.autoMatchCalibrations = checked;
      try { nebulisConfig.save(); } catch (e) { /* kept for this session only */ }
   };

   // The nights already on disk come unticked: these put the ticks back, or take them off again.
   this.tickAllButton = new PushButton(this);
   this.tickAllButton.text = "Tick all";
   this.tickAllButton.toolTip = "Tick every night, the ones already downloaded too";
   this.tickAllButton.onClick = function() {
      self.tickNights(function() { return true; });
   };
   this.tickNewButton = new PushButton(this);
   this.tickNewButton.text = "Tick new only";
   this.tickNewButton.toolTip = "Tick only the nights not downloaded yet";
   this.tickNewButton.onClick = function() {
      self.tickNights(function(node) { return !node.downloaded; });
   };
   var tickSizer = new HorizontalSizer;
   tickSizer.spacing = 6;
   tickSizer.add(this.tickAllButton);
   tickSizer.add(this.tickNewButton);
   tickSizer.addStretch();
   this.tickAllButton.setScaledMinHeight(NEBULIS_BUTTON_HEIGHT);
   this.tickNewButton.setScaledMinHeight(NEBULIS_BUTTON_HEIGHT);

   var downloadOptionsSizer = new VerticalSizer;
   downloadOptionsSizer.spacing = 4;
   downloadOptionsSizer.add(tickSizer);
   downloadOptionsSizer.addSpacing(4);
   downloadOptionsSizer.add(this.keptOnlyCheck);
   downloadOptionsSizer.add(this.calibrationCheck);
   downloadOptionsSizer.add(this.zipCheck);
   downloadOptionsSizer.addStretch();

   var pickSizer = new HorizontalSizer;
   pickSizer.spacing = 8;
   pickSizer.add(this.filterTree, 40);
   pickSizer.add(downloadOptionsSizer, 60);


   var sessionsSizer = new VerticalSizer;
   sessionsSizer.spacing = 6;
   sessionsSizer.add(this.sessionsTree, 65);
   sessionsSizer.add(pickSizer, 35);

   var sessionDetailSizer = new HorizontalSizer;
   sessionDetailSizer.spacing = 8;
   sessionDetailSizer.add(this.detailGroupBox, 48);
   sessionDetailSizer.add(sessionsSizer, 52);

   // Download Action Area (Download directory field is kept in Settings window!)
   this.pathPreviewLabel = new Label(this);
   this.pathPreviewLabel.useRichText = true;
   this.pathPreviewLabel.margin = 2;

   this.updateWorkspacePathPreview = function() {
      var lightsP = self.selectedObject ? self.lightsDirOf(self.selectedObject) : nebulisConfig.getResolvedLightsDir("Target");
      self.pathPreviewLabel.text = "<small style='color: #888;'>Destination: <b>" + lightsP + "</b> &nbsp; <i>(configure directory in ⚙ Settings)</i></small>";
   };
   this.updateWorkspacePathPreview();

   this.downloadButton = new PushButton(this);
   this.downloadButton.text = "Download";
   this.downloadButton.styleSheet = NEBULIS_PRIMARY_BUTTON;
   this.downloadButton.toolTip = "Download the ticked nights' light sub-frames into your local lights folder";
   this.downloading = false;
   this.stopRequested = false;
   this.downloadButton.onClick = function() {
      // While a download runs, the same button stops it after the current file.
      if (self.downloading) {
         self.stopRequested = true;
         self.downloadButton.text = "Stopping...";
         return;
      }
      self.startWorkspaceDownload();
   };

   this.openCalTabButton = new PushButton(this);
   this.openCalTabButton.text = "Go to Calibration Library ➔";
   this.openCalTabButton.toolTip = "Switch to Calibration Library tab to browse and download Darks, Flats, and Bias";
   this.openCalTabButton.onClick = function() {
      if (self.tabBox) self.tabBox.currentPageIndex = 1;
      self.updateCalPathPreview();
      self.tickMatchedCalibrations();
   };

   var actionSizer = new HorizontalSizer;
   actionSizer.spacing = 8;
   actionSizer.add(this.pathPreviewLabel, 100);
   actionSizer.add(this.openCalTabButton);
   actionSizer.add(this.downloadButton);

   var tab1Sizer = new VerticalSizer;
   tab1Sizer.spacing = 8;
   tab1Sizer.add(searchSizer);
   tab1Sizer.add(this.objectTree, 60);
   tab1Sizer.add(sessionDetailSizer, 40);
   tab1Sizer.add(actionSizer);
   browseControl.sizer = tab1Sizer;

   // ==========================================
   // TAB 2: Calibration Library Browser
   // ==========================================
   var calLibControl = new Control(this);

   var calLibInfo = new Label(this);
   calLibInfo.wordWrapping = true;
   calLibInfo.text = "Browse all Master Darks, Flats, Bias, and Flat-Darks from your Nebulis library. " +
                     "For Flats, the linked target object is displayed below. Expand any group to view subframes.";

   // Search & Filter Row
   var calSearchLabel = new Label(this);
   calSearchLabel.text = "Filter Calibrations:";
   calSearchLabel.textAlignment = TextAlign_Right | TextAlign_VertCenter;

   this.calSearchEdit = new Edit(this);
   this.calSearchEdit.toolTip = "Filter calibrations by frame type, rig name, linked object, gain, or exposure";
   this.calSearchEdit.onTextUpdated = function() {
      self.filterCalLibraryTree();
   };

   this.calTypeCombo = new ComboBox(this);
   this.calTypeCombo.addItem("All Types");
   this.calTypeCombo.addItem("Darks only");
   this.calTypeCombo.addItem("Flats only");
   this.calTypeCombo.addItem("Bias only");
   this.calTypeCombo.addItem("Flat-Darks only");
   this.calTypeCombo.onItemSelected = function() {
      self.filterCalLibraryTree();
   };

   this.refreshCalLibButton = new PushButton(this);
   this.refreshCalLibButton.text = "Refresh Library";
   this.refreshCalLibButton.onClick = function() {
      self.loadCalibrationLibraryData();
   };

   var calFilterRow = new HorizontalSizer;
   calFilterRow.spacing = 6;
   calFilterRow.add(calSearchLabel);
   calFilterRow.add(this.calSearchEdit, 100);
   calFilterRow.add(this.calTypeCombo);
   calFilterRow.add(this.refreshCalLibButton);

   // TreeBox for all calibrations (7 columns: includes Linked Object for flats!)
   this.allCalTree = new TreeBox(this);
   this.allCalTree.headerVisible = true;
   this.allCalTree.numberOfColumns = 7;
   this.allCalTree.setHeaderText(0, "Calibration Set / Subframe File");
   this.allCalTree.setHeaderText(1, "Type");
   this.allCalTree.setHeaderText(2, "Rig / Scope");
   this.allCalTree.setHeaderText(3, "Linked Object");
   this.allCalTree.setHeaderText(4, "Exp / Bin / Gain");
   this.allCalTree.setHeaderText(5, "Temp / Filter");
   this.allCalTree.setHeaderText(6, "Files / Size");
   this.allCalTree.setScaledMinSize(860, 260);

   // Destination folder note (download directory configured in Settings window!)
   this.calDestNoteLabel = new Label(this);
   this.calDestNoteLabel.useRichText = true;
   this.updateCalPathPreview = function() {
      var calPath = nebulisConfig.getResolvedCalibrationsDir(self.selectedObject ? objectFolderName(self.selectedObject) : "Target");
      self.calDestNoteLabel.text = "<small style='color: #888;'>Destination: <b>" + calPath + "</b> &nbsp; <i>(configure directory in ⚙ Settings)</i></small>";
   };
   this.updateCalPathPreview();

   // Action buttons
   this.selectAllCalButton = new PushButton(this);
   this.selectAllCalButton.text = "Select All";
   this.selectAllCalButton.onClick = function() {
      self.setAllCalChecked(true);
   };

   this.deselectAllCalButton = new PushButton(this);
   this.deselectAllCalButton.text = "Deselect All";
   this.deselectAllCalButton.onClick = function() {
      self.setAllCalChecked(false);
   };

   this.downloadCalLibButton = new PushButton(this);
   this.downloadCalLibButton.text = "Download";
   this.downloadCalLibButton.styleSheet = NEBULIS_PRIMARY_BUTTON;
   this.downloadCalLibButton.toolTip = "Download the ticked calibration sets into the calibrations folder";
   this.downloadCalLibButton.onClick = function() {
      self.downloadSelectedCalibrations();
   };

   var calActionRow = new HorizontalSizer;
   calActionRow.spacing = 8;
   calActionRow.add(this.calDestNoteLabel, 100);
   calActionRow.add(this.selectAllCalButton);
   calActionRow.add(this.deselectAllCalButton);
   calActionRow.add(this.downloadCalLibButton);

   var tabCalSizer = new VerticalSizer;
   tabCalSizer.spacing = 8;
   tabCalSizer.margin = 6;
   tabCalSizer.add(calLibInfo);
   tabCalSizer.add(calFilterRow);
   tabCalSizer.add(this.allCalTree, 100);
   tabCalSizer.add(calActionRow);
   calLibControl.sizer = tabCalSizer;

   // ==========================================
   // TAB 3: Project Management & Cloud Sync
   // ==========================================
   var projectControl = new Control(this);

   var projInfo = new Label(this);
   projInfo.wordWrapping = true;
   projInfo.text = "Back up your PixInsight work with the object it belongs to: process icons (.xpsm), project files, or a .zip of a whole " +
                   "project. Files appear under the object's Project archives in Nebulis. Uploading needs an admin API key.";

   this.projFilesTree = new TreeBox(this);
   this.projFilesTree.headerVisible = true;
   this.projFilesTree.numberOfColumns = 3;
   this.projFilesTree.setHeaderText(0, "Project File");
   this.projFilesTree.setHeaderText(1, "Size");
   this.projFilesTree.setHeaderText(2, "Uploaded");
   // Small enough that the Publish group, this list and the buttons under it fit in the dialog's
   // minimum height: at 240 the tab ran short and the list drew over its buttons. It stretches anyway.
   this.projFilesTree.setScaledMinSize(860, 120);

   this.refreshProjFilesButton = new PushButton(this);
   this.refreshProjFilesButton.text = "Refresh Server Project Files";
   this.refreshProjFilesButton.onClick = function() {
      self.loadProcessingProject();
   };

   this.saveIconsButton = new PushButton(this);
   this.saveIconsButton.text = "Sync Process Icons (.xpsm) to Nebulis...";
   this.saveIconsButton.toolTip = "Upload a saved .xpsm process icons file to this object's project archives in Nebulis";
   this.saveIconsButton.onClick = function() {
      self.exportWorkspaceIcons();
   };

   this.uploadProjectFileButton = new PushButton(this);
   this.uploadProjectFileButton.text = "Upload Project File or .zip...";
   this.uploadProjectFileButton.onClick = function() {
      self.uploadLocalProjectFile();
   };

   var projActionSizer = new HorizontalSizer;
   projActionSizer.spacing = 8;
   projActionSizer.add(this.refreshProjFilesButton);
   projActionSizer.addSpacing(16);
   projActionSizer.add(this.saveIconsButton);
   projActionSizer.add(this.uploadProjectFileButton);
   projActionSizer.addStretch();
   this.refreshProjFilesButton.setScaledMinHeight(NEBULIS_BUTTON_HEIGHT);
   this.saveIconsButton.setScaledMinHeight(NEBULIS_BUTTON_HEIGHT);
   this.uploadProjectFileButton.setScaledMinHeight(NEBULIS_BUTTON_HEIGHT);

   // Publish the finished picture: the active image window, as a processed image of the object.
   var publishGroup = new GroupBox(this);
   publishGroup.title = "Publish the finished picture";

   this.activeImageLabel = new Label(this);
   this.activeImageLabel.useRichText = true;
   this.activeImageLabel.wordWrapping = true;

   var publishTitleLabel = new Label(this);
   publishTitleLabel.text = "Title:";
   publishTitleLabel.textAlignment = TextAlign_Left | TextAlign_VertCenter;
   this.publishTitleEdit = new Edit(this);
   this.publishTitleEdit.toolTip = "Shown with the picture in Nebulis (optional)";

   var publishFormatLabel = new Label(this);
   publishFormatLabel.text = "As:";
   publishFormatLabel.textAlignment = TextAlign_Left | TextAlign_VertCenter;
   this.publishFormatCombo = new ComboBox(this);
   this.publishFormatCombo.addItem("JPEG (for display)");
   this.publishFormatCombo.addItem("TIFF 16-bit (full quality, larger)");
   this.publishFormatCombo.currentItem = 0;

   var publishRow = new HorizontalSizer;
   publishRow.spacing = 6;
   publishRow.add(publishTitleLabel);
   publishRow.add(this.publishTitleEdit, 100);
   publishRow.addSpacing(12);
   publishRow.add(publishFormatLabel);
   publishRow.add(this.publishFormatCombo);

   this.publishNightsTree = new TreeBox(this);
   this.publishNightsTree.headerVisible = true;
   this.publishNightsTree.numberOfColumns = 1;
   this.publishNightsTree.setHeaderText(0, "Nights it was made from");
   this.publishNightsTree.rootDecoration = false;
   this.publishNightsTree.setScaledMinSize(220, 90);
   this.publishNightsTree.toolTip = "The picture shows under these nights in Nebulis. None ticked: under the object only.";

   this.markProcessedCheck = new CheckBox(this);
   this.markProcessedCheck.text = "Mark the object as Processed";
   this.markProcessedCheck.toolTip = "Set the object's status to Processed in Nebulis, as the web app offers after an upload";

   this.publishButton = new PushButton(this);
   this.publishButton.text = "Publish to Nebulis";
   this.publishButton.styleSheet = NEBULIS_PRIMARY_BUTTON;
   this.publishButton.toolTip = "Export the active image and upload it as a processed image of this object. Needs an admin API key.";
   this.publishButton.onClick = function() {
      self.publishActiveImage();
   };

   var publishSide = new VerticalSizer;
   publishSide.spacing = 6;
   publishSide.add(this.activeImageLabel);
   publishSide.add(publishRow);
   publishSide.add(this.markProcessedCheck);
   publishSide.addStretch();
   var publishButtonRow = new HorizontalSizer;
   publishButtonRow.addStretch();
   publishButtonRow.add(this.publishButton);
   publishSide.add(publishButtonRow);

   var publishSizer = new HorizontalSizer;
   publishSizer.margin = 8;
   publishSizer.spacing = 10;
   publishSizer.add(publishSide, 100);
   publishSizer.add(this.publishNightsTree);
   publishGroup.sizer = publishSizer;

   var tab2Sizer = new VerticalSizer;
   tab2Sizer.spacing = 8;
   tab2Sizer.margin = 6;
   tab2Sizer.add(publishGroup);
   tab2Sizer.add(projInfo);
   tab2Sizer.add(this.projFilesTree, 100);
   tab2Sizer.add(projActionSizer);
   projectControl.sizer = tab2Sizer;

   // Main Tab Box (exactly 3 tabs)
   this.tabBox = new TabBox(this);
   this.tabBox.addPage(browseControl, "Library && Download");
   this.tabBox.addPage(calLibControl, "Calibration Library");
   this.tabBox.addPage(projectControl, "Project Sync");
   this.tabBox.onPageSelected = function(index) {
      if (index === 1) {
         self.updateCalPathPreview();
         self.tickMatchedCalibrations();
      }
      if (index === 2) self.refreshPublishChoices();
   };

   // Bottom log: every message in full, scrolled to the latest line.
   this.logView = new TextBox(this);
   this.logView.readOnly = true;
   this.logView.setScaledMinSize(860, 110);
   this.logLines = [];

   // Under the log, while a download runs: files, calibration sets, size, speed and time left.
   this.progressBar = new NebulisProgressBar(this);
   this.progressBar.visible = false;

   // Bottom: Close. Settings is the header's button.
   this.closeButton = new PushButton(this);
   this.closeButton.text = "Close";
   this.closeButton.onClick = function() {
      self.ok();
   };

   var bottomSizer = new HorizontalSizer;
   bottomSizer.spacing = 8;
   bottomSizer.addStretch();
   bottomSizer.add(this.closeButton);

   // Overall Dialog Sizer
   var mainSizer = new VerticalSizer;
   mainSizer.margin = 8;
   mainSizer.spacing = 6;
   mainSizer.add(this.headerControl);
   mainSizer.add(this.tabBox, 100);
   mainSizer.add(this.logView);
   mainSizer.add(this.progressBar);
   mainSizer.add(bottomSizer);
   this.sizer = mainSizer;

   // -------------------------------------------------------------------------
   // Event Handlers & Operations
   // -------------------------------------------------------------------------
   this.log = function(msg) {
      console.writeln("[Nebulis] " + msg);
      // The last 500 lines: setting the whole text each time stays quick that way.
      this.logLines.push(String(msg));
      if (this.logLines.length > 500) this.logLines.splice(0, this.logLines.length - 500);
      this.logView.text = this.logLines.join("\n");
      if (typeof this.logView.end === "function") this.logView.end();
      processUIMessages();
   };

   /**
    * The progress of one download run. `begin` shows the bar; `add` counts what is to fetch;
    * `fileDone`/`setDone`/`failed` count what came; `partial` is the bytes of the file being fetched now.
    * The bar repaints at most four times a second.
    */
   this.progress = {
      dialog: this,
      begin: function() {
         this.state = { filesDone: 0, filesTotal: 0, setsDone: 0, setsTotal: 0, failed: 0, bytesDone: 0, bytesTotal: 0 };
         this.inFlight = 0;
         this.startedAt = Date.now();
         this.shownAt = 0;
         this.dialog.progressBar.visible = true;
         this.show(true);
      },
      add: function(files, sets, bytes) {
         this.state.filesTotal += files;
         this.state.setsTotal += sets;
         this.state.bytesTotal += bytes || 0;
         this.show(true);
      },
      fileDone: function(bytes) {
         this.state.filesDone++;
         this.state.bytesDone += bytes || 0;
         this.inFlight = 0;
         this.show(true);
      },
      setDone: function(bytes) {
         this.state.setsDone++;
         this.state.bytesDone += bytes || 0;
         this.inFlight = 0;
         this.show(true);
      },
      /** A file or set that failed: counted as failed, its bytes leave what is left to fetch. */
      failed: function(bytes) {
         this.state.failed++;
         this.state.bytesTotal -= bytes || 0;
         this.inFlight = 0;
         this.show(true);
      },
      partial: function(bytes) {
         this.inFlight = bytes;
         this.show(false);
      },
      show: function(now) {
         if (!this.state) return;
         var t = Date.now();
         if (!now && t - this.shownAt < 250) return;
         this.shownAt = t;
         var view = {
            filesDone: this.state.filesDone, filesTotal: this.state.filesTotal,
            setsDone: this.state.setsDone, setsTotal: this.state.setsTotal, failed: this.state.failed,
            bytesDone: this.state.bytesDone + this.inFlight, bytesTotal: this.state.bytesTotal
         };
         var p = progressText(view, (t - this.startedAt) / 1000);
         this.dialog.progressBar.setProgress(p.fraction, p.text);
         processUIMessages();
      },
      end: function() {
         this.state = null;
         this.dialog.progressBar.visible = false;
      }
   };

   this.openSettingsDialog = function() {
      var dlg = new NebulisSettingsDialog(this.client);
      if (dlg.execute()) {
         this.log("Settings saved to PixInsight registry.");
         this.updateWorkspacePathPreview();
         this.updateCalPathPreview();
         this.loadLibraryData();
      }
   };

   this.testConnection = function() {
      this.connStatusLabel.text = "Status: Testing connection...";
      processUIMessages();
      this.client.config.serverUrl = this.serverUrlEdit.text.trim();
      this.client.config.apiKey = this.apiKeyEdit.text.trim();
      var res = this.client.testConnection();
      if (res.ok) {
         this.connStatusLabel.text = "Status: OK! Successfully connected to Nebulis.";
         this.connStatusLabel.styleSheet = "color: green;";
         self.loadLibraryData();
      } else {
         if (res.statusCode === 401) {
            this.connStatusLabel.text = "Status: API Key required or invalid (Settings > Account > API Key)";
         } else {
            this.connStatusLabel.text = "Status: Failed: " + res.message;
         }
         this.connStatusLabel.styleSheet = "color: red;";
      }
   };

   /** Forgets the selected object and everything shown for it: its details, nights, filters and project files. */
   this.clearSelection = function() {
      this.selectedObject = null;
      this.currentSessions = [];
      this.sessionsTree.clear();
      this.projFilesTree.clear();
      this.infoBox.text = "Select an object to inspect details.";
      this.loadDSOThumbnail(null);
      this.refreshFilterChoices();
      this.updateWorkspacePathPreview();
      this.updateCalPathPreview();
   };

   this.loadLibraryData = function() {
      // Another server (or key) has other objects: what was selected belongs to the old one, and a download
      // would ask the new server for it.
      var source = this.client.normalizeBaseUrl() + "|" + (this.client.config.apiKey || "");
      if (this.loadedFrom !== undefined && this.loadedFrom !== source) {
         // The lists too: if the new server or key does not answer, the old objects would still be listed,
         // and picking one would ask the new server for it.
         this.clearSelection();
         this.allObjects = [];
         this.filterObjectList();
         this.allCalibrations = [];
         this.filterCalLibraryTree();
         this.calChecked = {};
         this.log("Server or API key changed: the previous library is no longer shown.");
      }
      var previousSource = this.loadedFrom;
      this.loadedFrom = source;
      if (!this.client.config.apiKey || this.client.config.apiKey.trim().length === 0) {
         this.infoBox.text = "<b>API Key Required</b><br/><br/>" +
            "Your Nebulis server requires an API Key.<br/><br/>" +
            "1. In your Nebulis web browser, open <b>Settings &gt; Account &gt; API Key</b>.<br/>" +
            "2. Click <b>New API Key</b> and copy it.<br/>" +
            "3. Click <b>⚙ Settings</b> (top right or bottom) to paste and save your key.";
         return;
      }

      try {
         this.log("Connecting to Nebulis library at " + this.client.normalizeBaseUrl() + "...");
         processUIMessages();
         this.allObjects = this.client.fetchObjects();
         this.log("Fetched " + this.allObjects.length + " objects from Nebulis.");
         if (this.selectedObject && !keepSelection(this.selectedObject, previousSource, source, this.allObjects)) this.clearSelection();
         this.filterObjectList();

         this.loadCalibrationLibraryData();
      } catch (err) {
         this.log("Notice: " + err.message);
         if (err.message && (err.message.indexOf("Authentication required") !== -1 || err.message.indexOf("401") !== -1)) {
            this.infoBox.text = "<b>API Key Required</b><br/><br/>" +
               "Your Nebulis server requires an API Key.<br/><br/>" +
               "1. In your Nebulis web browser, open <b>Settings &gt; Account &gt; API Key</b>.<br/>" +
               "2. Click <b>Generate API Key</b> and copy it.<br/>" +
               "3. Click <b>⚙ Settings</b> above to configure and save your API Key.";
         }
      }
   };

   this.loadCalibrationLibraryData = function() {
      try {
         this.allCalibrations = this.client.fetchCalibrations();
         this.log("Loaded " + this.allCalibrations.length + " calibration sets from library.");
         this.filterCalLibraryTree();
      } catch (e) {
         this.log("Error loading calibrations: " + e.message);
      }
   };

   this.filterCalLibraryTree = function() {
      // Searching rebuilds the list: keep what was ticked.
      if (!this.calChecked) this.calChecked = {};
      for (var c = 0; c < this.allCalTree.numberOfChildren; ++c) {
         var prev = this.allCalTree.child(c);
         if (prev.calGroup) this.calChecked[calibrationSetId(prev.calGroup)] = prev.checked;
      }
      this.allCalTree.clear();
      var query = (this.calSearchEdit.text || "").toLowerCase().trim();
      var filterIdx = this.calTypeCombo ? this.calTypeCombo.currentItem : 0;

      for (var i = 0; i < this.allCalibrations.length; ++i) {
         var grp = this.allCalibrations[i];
         var type = (grp.frameType || "").toLowerCase();

         if (filterIdx === 1 && type !== "dark") continue;
         if (filterIdx === 2 && type !== "flat") continue;
         if (filterIdx === 3 && type !== "bias") continue;
         if (filterIdx === 4 && type !== "flatdark") continue;

         var linkedDisplay = grp.linkedObject || "—";
         if (type === "flat" || type === "flatdark") {
            if (!grp.attachments || grp.attachments.length === 0) {
               linkedDisplay = "Unattached (Shared)";
            }
         } else if (type === "dark" || type === "bias") {
            linkedDisplay = "Rig Master (" + (grp.scopeLabel || "All") + ")";
         }

         var searchTarget = (grp.name + " " + grp.frameType + " " + (grp.scopeLabel || "") + " " + (grp.filter || "") + " " + linkedDisplay).toLowerCase();
         if (query.length > 0 && searchTarget.indexOf(query) === -1) continue;

         var groupNode = new TreeBoxNode(this.allCalTree);
         groupNode.checkable = true;
         groupNode.checked = !!(this.calChecked && this.calChecked[calibrationSetId(grp)]);
         groupNode.setText(0, grp.name || grp.typeLabel);
         groupNode.setText(1, grp.typeLabel || grp.frameType);
         groupNode.setText(2, grp.scopeLabel || "Default");
         groupNode.setText(3, linkedDisplay);
         groupNode.setText(4, grp.exposure + "s | Bin " + grp.binning + " | Gain " + (grp.gain !== null ? grp.gain : "-"));
         groupNode.setText(5, (grp.filter ? ("[" + grp.filter + "] ") : "") + (grp.sensorTempC !== null ? (grp.sensorTempC + "°C") : "-"));

         var mb = grp.bytes ? (Math.round(grp.bytes / (1024 * 1024)) + " MB") : "";
         groupNode.setText(6, grp.fileCount + " files" + (mb ? " (" + mb + ")" : ""));
         groupNode.calGroup = grp;

         if (grp.files && grp.files.length > 0) {
            for (var f = 0; f < grp.files.length; ++f) {
               var file = grp.files[f];
               var fileNode = new TreeBoxNode(groupNode);
               fileNode.setText(0, file.name);
               fileNode.setText(1, grp.frameType);
               fileNode.setText(2, grp.scopeLabel || "");
               fileNode.setText(3, linkedDisplay);
               var expStr = (file.info && file.info.exposureSec !== undefined) ? (file.info.exposureSec + "s") : (grp.exposure + "s");
               var gainStr = (file.info && file.info.gain !== undefined) ? ("Gain " + file.info.gain) : "";
               fileNode.setText(4, expStr + (gainStr ? (" | " + gainStr) : ""));
               var fileFilter = (file.info && file.info.filterLabel) ? file.info.filterLabel : grp.filter;
               fileNode.setText(5, (fileFilter ? ("[" + fileFilter + "] ") : "") + ((file.info && file.info.sensorTempC !== undefined) ? (file.info.sensorTempC + "°C") : ""));
               fileNode.setText(6, file.size ? (Math.round(file.size / (1024 * 1024) * 10) / 10 + " MB") : "");
            }
         }
      }
      if (typeof this.allCalTree.adjustColumnWidthToContents === "function") this.allCalTree.adjustColumnWidthToContents(0);
   };

   this.setAllCalChecked = function(checked) {
      if (!this.calChecked) this.calChecked = {};
      for (var i = 0; i < this.allCalTree.numberOfChildren; ++i) {
         var node = this.allCalTree.child(i);
         node.checked = checked;
         if (node.calGroup) this.calChecked[calibrationSetId(node.calGroup)] = checked;
      }
   };

   /**
    * With "With matching darks, flats and bias" on, ticks in this list the sets Nebulis matches to the
    * ticked nights and filters of the selected object (and only those). Done once per object and
    * choice of nights, filters and kept frames, so ticks changed by hand afterwards stay.
    */
   this.tickMatchedCalibrations = function() {
      if (!this.selectedObject || !this.calibrationCheck.checked) return;
      var pick = this.downloadPick();
      if (!pick) return;
      var objId = this.selectedObject.id || this.selectedObject.name;
      var context = objId + "|" + JSON.stringify(pick);
      if (this.calTickContext === context) return;
      this.calTickContext = context;
      try {
         this.log("Matching calibration frames for " + (this.selectedObject.name || objId) + "...");
         processUIMessages();
         var match = calibrationBundlesFor(this.client.fetchStackingPlan(objId, pick.dates, !pick.keptOnly), pick.filters);
         this.calChecked = {};
         for (var b = 0; b < match.bundles.length; ++b) this.calChecked[calibrationSetId(match.bundles[b])] = true;
         var ticked = 0;
         for (var i = 0; i < this.allCalTree.numberOfChildren; ++i) {
            var node = this.allCalTree.child(i);
            if (!node.calGroup) continue;
            node.checked = !!this.calChecked[calibrationSetId(node.calGroup)];
            if (node.checked) ticked++;
         }
         var errors = 0;
         for (var q = 0; q < match.problems.length; ++q) {
            if (match.problems[q].severity === "error") errors++;
            this.log("Calibration " + match.problems[q].severity + ": " + match.problems[q].text);
         }
         this.log("Ticked " + ticked + " calibration set(s) matched to " + (this.selectedObject.name || objId) +
                  (errors > 0 ? " (" + errors + " missing, see above)." : "."));
      } catch (e) {
         this.calTickContext = null;
         this.log("Calibration matching: " + e.message);
      }
   };

   this.downloadSelectedCalibrations = function() {
      var destDir = this.calLibDestDirEdit.text.trim();
      if (!destDir) {
         (new MessageBox("Please specify a destination folder for calibrations.", "Nebulis", StdIcon_Warning, StdButton_Ok)).execute();
         return;
      }

      var selectedGroups = [];
      for (var i = 0; i < this.allCalTree.numberOfChildren; ++i) {
         var node = this.allCalTree.child(i);
         if (node.checked && node.calGroup) {
            selectedGroups.push(node.calGroup);
         }
      }

      if (selectedGroups.length === 0) {
         (new MessageBox("Please check at least one calibration set to download.", "Nebulis", StdIcon_Warning, StdButton_Ok)).execute();
         return;
      }

      if (!File.directoryExists(destDir)) {
         File.createDirectory(destDir, true);
      }

      this.log("Starting download of " + selectedGroups.length + " calibration bundles to " + destDir + "...");

      var downloadedCount = 0;
      var failedCount = 0;
      var self2 = this;
      this.progress.begin();
      for (var s0 = 0; s0 < selectedGroups.length; ++s0) this.progress.add(0, 1, selectedGroups[s0].bytes || 0);

      for (var g = 0; g < selectedGroups.length; ++g) {
         var grp = selectedGroups[g];
         var counted = false;
         try {
            var linkData = this.client.requestCalibrationDownloadLink(grp.scope, grp.folderName, grp.key);
            if (linkData && (linkData.url || linkData.downloadUrl)) {
               var dlUrl = linkData.url || linkData.downloadUrl;
               var zipName = linkData.filename || (grp.frameType + "_" + (g + 1) + ".zip");
               var targetFile = destDir + "/" + zipName;
               this.log("Downloading " + zipName + " (" + grp.fileCount + " files)...");

               this.client.downloadFileToDisk(dlUrl, targetFile, function(bytes) {
                  self2.progress.partial(bytes);
               });
               if (File.exists(targetFile)) {
                  this.log("Saved " + zipName + " (" + formatBytes(getFileSize(targetFile)) + ").");
                  downloadedCount++;
                  counted = true;
                  this.progress.setDone(grp.bytes || 0);
               }
            }
         } catch (e) {
            this.log("Error downloading " + (grp.name || grp.key) + ": " + e.message);
         }
         if (!counted) {
            failedCount++;
            this.progress.failed(grp.bytes || 0);
         }
      }
      this.progress.end();

      var msg = "Downloaded " + downloadedCount + " calibration bundle(s) successfully into:\n" + destDir;
      if (failedCount > 0) msg += "\n\n(" + failedCount + " bundles failed to download)";
      (new MessageBox(msg, "Nebulis Calibrations", StdIcon_Information, StdButton_Ok)).execute();
   };

   this.filterObjectList = function() {
      this.objectTree.clear();
      var term = this.searchEdit.text;
      this.filteredObjects = [];

      for (var i = 0; i < this.allObjects.length; ++i) {
         var obj = this.allObjects[i];
         var name = (obj.name || obj.displayName || obj.id || "").toString();
         var constel = (obj.constellation || "").toString();
         var type = (obj.type || obj.classification || "Deep Sky").toString();

         if (!objectMatchesSearch(obj, term)) continue;

         this.filteredObjects.push(obj);

         var node = new TreeBoxNode(this.objectTree);
         node.setText(0, name);
         node.setText(1, constel);
         node.setText(2, type);
         node.setText(3, String(obj.sessionCount !== undefined ? obj.sessionCount : (obj.sessions ? obj.sessions.length : 1)));
         // Filled in when the object is selected (see onObjectSelected): the list does not carry it.
         node.setText(4, obj.totalExposure ? formatIntegration(obj.totalExposure) : "");
      }
   };

   this.loadDSOThumbnail = function(obj) {
      if (!obj) {
         if (this.dsoThumbnail) this.dsoThumbnail.setBitmap(null);
         return;
      }

      var thumbUrl = obj.thumbnailUrl;
      if (!thumbUrl && (obj.id || obj.catalogId)) {
         thumbUrl = "/api/v1/library/objects/" + encodeURIComponent(obj.id || obj.catalogId) + "/thumbnail";
      }

      if (!thumbUrl) {
         if (this.dsoThumbnail) this.dsoThumbnail.setBitmap(null);
         return;
      }

      try {
         var tmpDir = (typeof File !== "undefined" && File.systemTempDirectory) ? File.systemTempDirectory : "/tmp";
         var localThumbPath = tmpDir + "/" + thumbnailCacheName(this.client.normalizeBaseUrl(), obj);

         // Download thumbnail from Nebulis server if not cached
         if (!File.exists(localThumbPath)) {
            this.client.downloadFileToDisk(thumbUrl, localThumbPath);
         }

         if (File.exists(localThumbPath)) {
            this.dsoThumbnail.loadFromFile(localThumbPath);
            return;
         }
      } catch (err) {
         // Silently fall back if thumbnail preview fails
      }
      if (this.dsoThumbnail) this.dsoThumbnail.setBitmap(null);
   };

   this.onObjectSelected = function(objName) {
      var found = null;
      for (var i = 0; i < this.filteredObjects.length; ++i) {
         var o = this.filteredObjects[i];
         if ((o.name || o.displayName || o.id) === objName) {
            found = o;
            break;
         }
      }
      if (!found) return;

      this.selectedObject = found;
      var objId = found.id || found.name;
      var folderName = found.folderName || found.folder || found.relativePath || found.id || "";
      var observatoryPath = "library/" + folderName;
      // The folder the download writes to, so the two never disagree.
      var localPath = this.lightsDirOf(found);

      var constel = found.constellation && found.constellation !== "Unknown" ? found.constellation : "";
      if (!constel && found.description) {
         var cm = found.description.match(/constellation\s+([A-Za-z]+)/i);
         if (cm) constel = cm[1];
      }
      if (!constel) constel = "Unknown";

      this.infoBox.text = "<b>Object:</b> " + (found.name || found.id) + "<br/>" +
                          "<b>Catalog ID:</b> " + (found.catalogId || found.id) + "<br/>" +
                          "<b>Constellation:</b> " + constel + "<br/>" +
                          "<b>Type:</b> " + (found.type || "Deep Sky Object") + "<br/>" +
                          "<b>Sessions:</b> " + (found.sessionCount !== undefined ? found.sessionCount : (found.sessions ? found.sessions.length : 1)) + "<br/>" +
                          "<b>Observatory:</b> " + observatoryPath + "<br/>" +
                          "<b>Local Lights:</b> <small>" + localPath + "</small>";

      // Load DSO Thumbnail Screenshot
      this.loadDSOThumbnail(found);

      // Load sessions
      this.sessionsTree.clear();
      try {
         this.currentSessions = this.client.fetchSessions(objId);
         for (var s = 0; s < this.currentSessions.length; ++s) {
            var sess = this.currentSessions[s];
            var sNode = new TreeBoxNode(this.sessionsTree);
            sNode.checkable = true;
            sNode.checked = true;
            sNode.session = sess;

            // Col 0: Session Date
            var dateStr = sess.sessionDate || sess.date || "Unknown Date";
            sNode.setText(0, dateStr);

            // Col 1: every filter and exposure of the night
            sNode.setText(1, sessionFilterText(sess));

            // Col 2: Subframes count
            var subframeCount = (sess.subFrameCount !== undefined && sess.subFrameCount !== null)
               ? sess.subFrameCount
               : ((sess.fitsCount !== undefined && sess.fitsCount !== null)
                  ? sess.fitsCount
                  : ((sess.fileCount !== undefined && sess.fileCount !== null)
                     ? sess.fileCount
                     : (sess.frameCount || "-")));
            sNode.setText(2, String(subframeCount));
            sNode.subframeText = String(subframeCount);

            // Col 3: Camera / Telescope Rig
            var rigStr = sess.telescopeName || sess.telescope || (sess.equipment && (sess.equipment.telescope || sess.equipment.camera)) || sess.camera || "Rig";
            var camStr = sess.cameraName || sess.camera || "";
            var equipCol = (camStr && camStr !== rigStr) ? (camStr + " / " + rigStr) : rigStr;
            sNode.setText(3, equipCol);
         }
      } catch (sessErr) {
         this.log("Sessions info: " + sessErr.message);
      }
      // The object list carries no integration time: the nights do, so show it once they are loaded.
      var totalSec = 0;
      for (var it = 0; it < this.currentSessions.length; ++it) totalSec += this.currentSessions[it].integrationSec || 0;
      var current = this.objectTree.currentNode;
      if (current) current.setText(4, formatIntegration(totalSec));
      this.infoBox.text += "<br/><b>Integration:</b> " + formatIntegration(totalSec);
      // The tick box takes room in the first column: fit it to the dates, or they show as "202...-22".
      this.markDownloadedNights(true);
      if (typeof this.sessionsTree.adjustColumnWidthToContents === "function") {
         this.sessionsTree.adjustColumnWidthToContents(0);
      }
      this.refreshFilterChoices();

      // Load processing project summary
      this.loadProcessingProject();
      this.refreshPublishChoices();

      // Update workspace path preview for the selected object
      this.updateWorkspacePathPreview();
      this.updateCalPathPreview();
   };

   this.loadProcessingProject = function() {
      if (!this.selectedObject) return;
      var objId = this.selectedObject.id || this.selectedObject.name;
      this.projFilesTree.clear();

      try {
         var archives = this.client.fetchProjectArchives(objId);
         if (archives.length > 0) {
            for (var f = 0; f < archives.length; ++f) {
               var file = archives[f];
               var fNode = new TreeBoxNode(this.projFilesTree);
               fNode.setText(0, file.originalName || file.filename);
               fNode.setText(1, formatBytes(file.size));
               fNode.setText(2, file.uploadedAt ? String(file.uploadedAt).substring(0, 16).replace("T", " ") : "-");
            }
         } else {
            var emptyNode = new TreeBoxNode(this.projFilesTree);
            emptyNode.setText(0, "No project files stored yet for this object.");
         }
      } catch (e) {
         this.log("Project sync inspect error: " + e.message);
      }
   };

   /** Unpacks a zip with the system's own tool (tar on Windows 10+/macOS, unzip elsewhere). */
   this.unzipInto = function(zipPath, destDir) {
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
   };

   /** The ticked nights' sessions. */
   /** Where the selected object's lights go: the same folder the download writes to. */
   this.lightsDirOf = function(obj) {
      return nebulisConfig.getResolvedLightsDir(this.folderNameOf(obj));
   };

   this.folderNameOf = function(obj) {
      return objectFolderName(obj);
   };

   /**
    * The lights folder of a rig (`file.rig`): `<object>/<RIG_…>/lights` when the object was shot
    * through several rigs, the usual lights folder otherwise. Each rig's folder runs in WBPP alone.
    */
   this.rigLightsDirs = function(obj) {
      var name = this.folderNameOf(obj);
      var single = nebulisConfig.getResolvedLightsDir(name);
      return function(rig) {
         if (!rig) return single;
         return nebulisConfig.getResolvedWorkspaceDir(name) + "/" + safePathPart(rig) + "/" + (nebulisConfig.lightsSubfolder || "lights");
      };
   };

   /** The calibrations folder of a rig, the same way: `<object>/<RIG_…>/calibrations`, or `<shared folder>/<RIG_…>`. */
   this.rigCalibrationDirs = function(obj) {
      var name = this.folderNameOf(obj);
      var single = nebulisConfig.getResolvedCalibrationsDir(name);
      var shared = nebulisConfig.useDedicatedCalibrationsDir && nebulisConfig.calibrationsDir && nebulisConfig.calibrationsDir.trim().length > 0;
      return function(rig) {
         if (!rig) return single;
         if (shared) return single + "/" + safePathPart(rig);
         return nebulisConfig.getResolvedWorkspaceDir(name) + "/" + safePathPart(rig) + "/" + (nebulisConfig.calibrationsSubfolder || "calibrations");
      };
   };

   /**
    * Marks the nights whose sub-frames are all in the lights folder already ("downloaded"). With
    * `retick`, only the other nights stay ticked: the usual run is "the new nights, then WBPP again".
    */
   this.markDownloadedNights = function(retick) {
      if (!this.selectedObject || !this.currentSessions || this.currentSessions.length === 0) return;
      var dates = [];
      for (var d = 0; d < this.currentSessions.length; ++d) {
         var date = this.currentSessions[d].date;
         if (date && dates.indexOf(date) < 0) dates.push(date);
      }
      var done = [];
      try {
         var files = this.client.listSubframes(this.selectedObject.id || this.selectedObject.name,
                                               { dates: dates, filters: [], keptOnly: this.keptOnlyCheck.checked });
         done = downloadedNights(files, this.rigLightsDirs(this.selectedObject), function(p) {
            return File.exists(p) ? getFileSize(p) : -1;
         });
      } catch (e) {
         this.log("Could not check which nights are downloaded: " + e.message);
         return;
      }
      var unticked = 0;
      for (var i = 0; i < this.sessionsTree.numberOfChildren; ++i) {
         var node = this.sessionsTree.child(i);
         if (!node.session) continue;
         node.downloaded = done.indexOf(node.session.date) >= 0;
         node.setText(2, (node.subframeText || "") + (node.downloaded ? "  · downloaded" : ""));
         if (typeof node.setToolTip === "function") {
            node.setToolTip(2, node.downloaded ? "Every sub-frame of this night is in the lights folder already" : "");
         }
         if (retick && node.downloaded && node.checked) {
            node.checked = false;
            unticked++;
         }
      }
      if (unticked > 0) {
         this.log(unticked + " night(s) already downloaded, left unticked: \"Tick all\" ticks them again.");
      }
      if (retick) this.refreshFilterChoices();
   };

   /** Ticks the nights `wanted(node)` says yes to, and unticks the others. */
   this.tickNights = function(wanted) {
      for (var i = 0; i < this.sessionsTree.numberOfChildren; ++i) {
         var node = this.sessionsTree.child(i);
         if (node.session) node.checked = wanted(node);
      }
      this.refreshFilterChoices();
   };

   this.checkedSessions = function() {
      var out = [];
      for (var i = 0; i < this.sessionsTree.numberOfChildren; ++i) {
         var node = this.sessionsTree.child(i);
         if (node.checked && node.session) out.push(node.session);
      }
      return out;
   };

   /** Lists the ticked nights' filters, keeping each one's tick (a new filter comes ticked). */
   this.refreshFilterChoices = function() {
      var was = {};
      for (var i = 0; i < this.filterTree.numberOfChildren; ++i) {
         var old = this.filterTree.child(i);
         was[old.text(0)] = old.checked;
      }
      this.filterTree.clear();
      var filters = filtersOfSessions(this.checkedSessions());
      for (var f = 0; f < filters.length; ++f) {
         var node = new TreeBoxNode(this.filterTree);
         node.checkable = true;
         node.checked = was[filters[f]] !== undefined ? was[filters[f]] : true;
         node.setText(0, filters[f]);
      }
   };

   /**
    * What to download: { dates, filters, keptOnly }. `filters` is empty when every filter is
    * ticked, so frames with no filter in their name still come down. Null when nothing is ticked.
    */
   this.downloadPick = function() {
      var sessions = this.checkedSessions();
      var dates = [];
      for (var d = 0; d < sessions.length; ++d) {
         if (sessions[d].date && dates.indexOf(sessions[d].date) < 0) dates.push(sessions[d].date);
      }
      if (dates.length === 0) return null;
      var filters = [];
      var all = true;
      for (var i = 0; i < this.filterTree.numberOfChildren; ++i) {
         var node = this.filterTree.child(i);
         if (node.checked) filters.push(node.text(0));
         else all = false;
      }
      if (!all && filters.length === 0) return null;
      return { dates: dates, filters: all ? [] : filters, keptOnly: this.keptOnlyCheck.checked };
   };

   this.startWorkspaceDownload = function() {
      if (!this.selectedObject) {
         (new MessageBox("Please select an object first.", "Nebulis", StdIcon_Warning, StdButton_Ok)).execute();
         return;
      }
      var pick = this.downloadPick();
      if (!pick) {
         (new MessageBox("Tick at least one night and one filter to download.", "Nebulis", StdIcon_Warning, StdButton_Ok)).execute();
         return;
      }

      var objId = this.selectedObject.id || this.selectedObject.name;
      var objCleanName = (this.selectedObject.name || objId).replace(/[^a-zA-Z0-9_\-]/g, "_");

      var targetObjDir = nebulisConfig.getResolvedWorkspaceDir(objCleanName);
      var lightsDir = this.lightsDirOf(this.selectedObject);
      var projDir = nebulisConfig.getResolvedProjectDir(objCleanName);
      var calDir = nebulisConfig.getResolvedCalibrationsDir(objCleanName);

      this.log("Starting lights download for " + objCleanName + ": " + pick.dates.length + " night(s)" +
               (pick.filters.length > 0 ? ", filters " + pick.filters.join(", ") : ", all filters") +
               (pick.keptOnly ? ", kept sub-frames only" : ""));
      this.log("Object folder: " + targetObjDir);

      this.downloading = true;
      this.stopRequested = false;
      var buttonText = this.downloadButton.text;
      this.downloadButton.text = "Stop";
      this.progress.begin();
      // The message comes up once the button is back to Download: shown inside the try, it said Stop until OK.
      var resultBox = null;
      try {
         if (!File.directoryExists(targetObjDir)) {
            File.createDirectory(targetObjDir, true);
         }
         if (!File.directoryExists(lightsDir)) {
            File.createDirectory(lightsDir, true);
         }
         if (!File.directoryExists(projDir)) {
            File.createDirectory(projDir, true);
         }

         // Everything to fetch is counted first, so the bar knows the whole run from the start.
         var lightsPlan = this.zipCheck.checked ? null : this.planLights(objId, pick, this.rigLightsDirs(this.selectedObject));
         var calPlan = null;
         var calError = null;
         if (this.calibrationCheck.checked) {
            try {
               calPlan = this.planCalibrations(objId, pick, this.rigCalibrationDirs(this.selectedObject));
            } catch (planErr) {
               calError = planErr;
            }
         }

         var summary = lightsPlan ? this.fetchLights(lightsPlan) : this.downloadLightsAsZip(objId, pick, lightsDir);

         var calSummary = "";
         if (calError) {
            this.log("Calibration frames: " + calError.message);
            calSummary = "\n\nCalibration frames could not be fetched: " + calError.message;
         } else if (calPlan) {
            calSummary = "\n\n" + this.fetchCalibrations(calPlan) +
                         (calPlan.byRig ? "\n• Calibrations saved in each rig's folder." : "\n• Calibrations saved to:\n  " + calDir);
         }

         var rigs = lightsPlan ? lightsPlan.rigs : [];
         var whereTo = rigs.length > 1
            ? "• Lights saved in one folder per rig, under:\n  " + targetObjDir + "\n  (" + rigs.join(", ") + "): run WBPP on each apart."
            : "• Lights saved to:\n  " + lightsDir;
         // WBPP cannot be opened with files from a script (see docs/PIXINSIGHT.md): say what to do there.
         // + Directory adds a folder's tree: not the object folder, which also holds processing_project.
         var next = this.stopRequested ? "" : (rigs.length > 1
            ? "\n\nNext, in WBPP, one rig at a time: + Directory with that RIG_ folder's lights, then its calibrations."
            : "\n\nNext, in WBPP: + Directory with the lights folder" + (calPlan ? ", then the calibrations folder." : "."));
         var summaryMsg = summary + "\n\n" +
                          "• Target Object: " + (this.selectedObject.name || objId) + "\n" +
                          whereTo + calSummary + next;
         resultBox = new MessageBox(summaryMsg, "Nebulis", StdIcon_Information, StdButton_Ok);
      } catch (err) {
         this.log("Download failed: " + err.message);
         resultBox = new MessageBox("Download failed: " + err.message, "Nebulis Error", StdIcon_Error, StdButton_Ok);
      } finally {
         this.downloading = false;
         this.stopRequested = false;
         this.downloadButton.text = buttonText;
         this.progress.end();
      }
      // The nights just fetched now show as downloaded; the ticks stay as they were.
      if (!this.zipCheck.checked) this.markDownloadedNights(false);
      processUIMessages();
      if (resultBox) resultBox.execute();
   };

   /**
    * Which sub-frames to fetch into `<lights>/<night>/<filter>/` (one lights folder per rig when
    * there are several, see rigLightsDirs): a file already there at the same
    * size is skipped, so running it again only fetches what is missing or was cut.
    */
   this.planLights = function(objId, pick, lightsDir) {
      var files = this.client.listSubframes(objId, pick);
      var plan = planSubframeFiles(files, lightsDir, function(p) {
         return File.exists(p) ? getFileSize(p) : -1;
      });
      plan.rigs = [];
      for (var r = 0; r < files.length; ++r) {
         if (files[r].rig && plan.rigs.indexOf(files[r].rig) < 0) plan.rigs.push(files[r].rig);
      }
      if (plan.rigs.length > 1) {
         this.log("Shot through " + plan.rigs.length + " rigs: one folder each, so WBPP never mixes them (" + plan.rigs.join(", ") + ").");
      }
      this.log(files.length + " sub-frame(s): " + plan.skip.length + " already here, " + plan.fetch.length +
               " to download (" + formatBytes(plan.bytes) + ").");
      var gone = this.client.lastMissing || [];
      if (gone.length > 0) {
         this.log(gone.length + " sub-frame(s) are listed in Nebulis but no longer on its disk, so they are skipped. " +
                  "If you moved or deleted them, press Rescan on their folder in Nebulis (Settings > Linked folders).");
      }
      this.progress.add(plan.fetch.length, 0, plan.bytes);
      return plan;
   };

   /**
    * The files `planLights` chose, up to `parallelDownloads` at once with curl (one at a time
    * without it). Stop ends the transfers under way at once: their `.part` files stay, and the
    * next download resumes them.
    */
   this.fetchLights = function(plan) {
      var self2 = this;
      var client = this.client;
      var slots = Math.max(1, Math.min(4, nebulisConfig.parallelDownloads || 1));
      var total = plan.fetch.length;
      var fetched = 0;
      var failed = [];
      var cut = 0;
      var next = 0;
      var active = [];
      var polledAt = 0;
      if (slots > 1 && total > 1) this.log("Downloading " + slots + " sub-frames at once.");

      var done = function(item) {
         fetched++;
         self2.progress.fileDone(item.file.size);
         self2.log("[" + item.index + "/" + total + "] " + item.file.night + " / " + (item.file.filter || "No filter") + " / " + item.file.name);
      };
      var fail = function(item, e) {
         failed.push(item.file.name);
         self2.progress.failed(item.file.size);
         self2.log("[" + item.index + "/" + total + "] " + item.file.name + " failed: " + e.message);
      };
      var showInFlight = function() {
         var bytes = 0;
         for (var k = 0; k < active.length; ++k) bytes += File.exists(active[k].part) ? getFileSize(active[k].part) : 0;
         self2.progress.partial(bytes);
         polledAt = Date.now();
      };

      while (active.length > 0 || (next < total && !this.stopRequested)) {
         // Fill the free slots.
         while (!this.stopRequested && active.length < slots && next < total) {
            var item = plan.fetch[next];
            item.index = ++next;
            var t = null;
            try {
               t = client.startLibraryFile(item.file.path, item.target, item.file.size);
            } catch (startErr) {
               fail(item, startErr);
               continue;
            }
            if (t === null) {
               // No curl: this file alone, the old way.
               try {
                  client.downloadLibraryFile(item.file.path, item.target, item.file.size, function(bytes) {
                     self2.progress.partial(bytes);
                  });
                  done(item);
               } catch (e) {
                  fail(item, e);
               }
               continue;
            }
            t.item = item;
            active.push(t);
         }
         if (this.stopRequested && active.length > 0) {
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

      var msg = (this.stopRequested ? "Lights download stopped." : "Lights download completed.") + "\n\n" +
                "• Downloaded: " + fetched + " file(s)\n" +
                "• Already here: " + plan.skip.length + " file(s)";
      if (this.stopRequested) {
         msg += "\n• Not fetched: " + (total - fetched - failed.length) + " file(s)" +
                (cut > 0 ? ", " + cut + " of them cut halfway (kept as .part, resumed next time)" : "");
      }
      if (failed.length > 0) msg += "\n• Failed: " + failed.length + " file(s)";
      if (failed.length > 0 || this.stopRequested) msg += "\n\nDownload again to fetch the rest: the files already here are skipped.";
      return msg;
   };

   /**
    * The darks, flats, flat-darks and bias the server matches to the ticked lights. A set already
    * unpacked in `<calibrations>/<type>/<set>/` is not fetched again.
    */
   this.planCalibrations = function(objId, pick, calDirOf) {
      this.log("Matching calibration frames on the server...");
      var plan = this.client.fetchStackingPlan(objId, pick.dates, !pick.keptOnly);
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
         if (File.directoryExists(setDir)) {
            out.here++;
            this.log("Calibration " + cal.type + " " + cal.name + (cal.rig ? " (" + cal.rig + ")" : "") + ": already here.");
            continue;
         }
         out.fetch.push({ cal: cal, typeDir: typeDir, setDir: setDir });
         this.progress.add(0, 1, cal.bytes || 0);
      }
      return out;
   };

   /** One zip per set, as `planCalibrations` chose them, unpacked into the set's folder. */
   this.fetchCalibrations = function(plan) {
      var match = plan.match;
      if (match.groups === 0) return "No calibration needed: these lights are already calibrated.";

      var self2 = this;
      var fetched = 0;
      var failed = 0;
      for (var b = 0; b < plan.fetch.length; ++b) {
         if (this.stopRequested) break;
         var cal = plan.fetch[b].cal;
         var typeDir = plan.fetch[b].typeDir;
         var setDir = plan.fetch[b].setDir;
         try {
            var link = this.client.requestCalibrationDownloadLink(cal.scope, cal.folderName, cal.key);
            var zipPath = typeDir + "/" + safePathPart(cal.name || cal.key) + ".zip";
            this.log("Calibration " + cal.type + " " + cal.name + (cal.rig ? " for " + cal.rig : "") + " (" + cal.fileCount + " file(s))...");
            this.client.downloadFileToDisk(link.url || link.downloadUrl, zipPath, function(bytes) {
               self2.progress.partial(bytes);
            });
            File.createDirectory(setDir, true);
            if (this.unzipInto(zipPath, setDir)) {
               File.remove(zipPath);
            } else {
               this.log("Could not unpack " + zipPath + ": unzip it into " + setDir + ".");
            }
            fetched++;
            this.progress.setDone(cal.bytes || 0);
         } catch (e) {
            failed++;
            this.progress.failed(cal.bytes || 0);
            this.log("Calibration " + cal.type + " " + cal.name + " failed: " + e.message);
         }
      }

      var errors = 0;
      for (var q = 0; q < match.problems.length; ++q) if (match.problems[q].severity === "error") errors++;
      var msg = "Calibration frames: " + fetched + " set(s) downloaded, " + plan.here + " already here" +
                (failed > 0 ? ", " + failed + " failed" : "") +
                (this.stopRequested && fetched + failed < plan.fetch.length ? ", " + (plan.fetch.length - fetched - failed) + " not fetched (stopped)" : "") + ".";
      if (match.problems.length > 0) {
         msg += "\n• " + errors + " missing, " + (match.problems.length - errors) + " to check (see the log).";
      }
      return msg;
   };

   /** The server zips the frames, the connector downloads and unpacks the zip (the older way, kept for slow links). */
   this.downloadLightsAsZip = function(objId, pick, lightsDir) {
      var zipDest = lightsDir + "/subframes.zip";
      var self2 = this;
      this.log("Preparing sub-frames from " + pick.dates.length + " session(s) on the server...");
      var zipBytes = this.client.downloadSubframes(objId, pick, zipDest, function(done, total) {
         self2.progressBar.setProgress(total > 0 ? done / total : 0, "Server is packing sub-frames: " + done + " / " + total);
      }, function(bytes) {
         self2.progress.partial(bytes);
      });
      this.log("Downloaded " + formatBytes(zipBytes) + ". Unpacking...");
      var unpacked = this.unzipInto(zipDest, lightsDir);
      if (unpacked) File.remove(zipDest);
      return "Lights download completed." +
             (unpacked ? "" : "\n\nThe archive could not be unpacked automatically. Unzip subframes.zip in that folder.");
   };

   this.exportWorkspaceIcons = function() {
      if (!this.selectedObject) {
         (new MessageBox("Please select an object first.", "Nebulis", StdIcon_Warning, StdButton_Ok)).execute();
         return;
      }

      var objId = this.selectedObject.id || this.selectedObject.name;
      var ofd = new OpenFileDialog;
      ofd.caption = "Select Process Icons File (.xpsm) to Sync with Nebulis";
      ofd.filters = [["PixInsight Process Icon Files (*.xpsm)", "*.xpsm"], ["All files", "*.*"]];
      ofd.initialPath = nebulisConfig.downloadDir;

      if (ofd.execute()) {
         var filePath = ofd.fileName;
         try {
            var relativeName = File.extractName(filePath) + File.extractExtension(filePath);
            this.log("Uploading " + relativeName + "...");
            processUIMessages();
            this.client.uploadProjectArchive(objId, filePath, relativeName);
            this.log("Uploaded " + relativeName + " to Nebulis.");
            this.loadProcessingProject();

            (new MessageBox("Process icons uploaded to this object's project archives in Nebulis.",
                            "Nebulis", StdIcon_Information, StdButton_Ok)).execute();
         } catch (e) {
            this.log("Upload failed: " + e.message);
            (new MessageBox("Upload failed: " + e.message, "Nebulis Error", StdIcon_Error, StdButton_Ok)).execute();
         }
      }
   };

   /**
    * What Publish works on: the active image window, the object's nights (the ones ticked for
    * download come ticked), and Processed offered unless the object already is.
    */
   this.refreshPublishChoices = function() {
      var win = (typeof ImageWindow !== "undefined") ? ImageWindow.activeWindow : null;
      if (win && !win.isNull) {
         var img = win.mainView.image;
         this.activeImageLabel.text = "Active image: <b>" + win.mainView.id + "</b> (" + img.width + " × " + img.height +
                                      (img.isColor ? ", color" : ", mono") + ")";
      } else {
         this.activeImageLabel.text = "<i>No image open in PixInsight: open the finished picture, then come back here.</i>";
      }
      if (!this.selectedObject) {
         this.publishButton.enabled = false;
         return;
      }
      this.publishButton.enabled = true;
      if (this.publishTitleEdit.text.trim().length === 0) this.publishTitleEdit.text = this.selectedObject.name || this.selectedObject.id;
      this.markProcessedCheck.checked = this.selectedObject.processingStatus !== "processed";
      this.markProcessedCheck.enabled = this.selectedObject.processingStatus !== "processed";

      var ticked = this.checkedSessions();
      var tickedDates = [];
      for (var t = 0; t < ticked.length; ++t) tickedDates.push(ticked[t].date);
      var was = {};
      for (var w = 0; w < this.publishNightsTree.numberOfChildren; ++w) {
         var old = this.publishNightsTree.child(w);
         was[old.text(0)] = old.checked;
      }
      this.publishNightsTree.clear();
      var sessions = this.currentSessions || [];
      for (var i = 0; i < sessions.length; ++i) {
         if (!sessions[i].date) continue;
         var node = new TreeBoxNode(this.publishNightsTree);
         node.checkable = true;
         node.setText(0, sessions[i].date);
         node.checked = was[sessions[i].date] !== undefined ? was[sessions[i].date] : tickedDates.indexOf(sessions[i].date) >= 0;
      }
   };

   /**
    * A copy of `view`'s image in a temporary file: JPEG 8-bit, or TIFF 16-bit. The copy goes
    * through a hidden window, so the user's own window keeps its file and its history.
    */
   this.exportImageForUpload = function(view, asTiff) {
      var img = view.image;
      var tmpDir = File.systemTempDirectory || "/tmp";
      var path = tmpDir + "/" + safePathPart(view.id) + "_" + Date.now() + (asTiff ? ".tif" : ".jpg");
      var copy = new ImageWindow(img.width, img.height, img.numberOfChannels, asTiff ? 16 : 8, false, img.isColor, "NebulisExport");
      try {
         if (typeof UndoFlag_NoSwapFile !== "undefined") copy.mainView.beginProcess(UndoFlag_NoSwapFile);
         else copy.mainView.beginProcess();
         copy.mainView.image.assign(img);
         copy.mainView.endProcess();
         if (!copy.saveAs(path, false, false, false, false)) throw new Error("PixInsight could not write " + path);
      } finally {
         copy.forceClose();
      }
      return path;
   };

   this.publishActiveImage = function() {
      if (!this.selectedObject) {
         (new MessageBox("Please select an object first.", "Nebulis", StdIcon_Warning, StdButton_Ok)).execute();
         return;
      }
      var win = ImageWindow.activeWindow;
      if (!win || win.isNull) {
         (new MessageBox("Open the finished picture in PixInsight first: Publish sends the active image window.",
                         "Nebulis", StdIcon_Warning, StdButton_Ok)).execute();
         return;
      }
      var view = win.mainView;
      // A linear image only looks right through the screen stretch: as a file it comes out almost black.
      var median = 1;
      try { median = view.image.median(); } catch (e) {}
      if (median < 0.01) {
         var linear = new MessageBox("\"" + view.id + "\" looks linear (not stretched yet): saved as a picture it will look almost black " +
                                     "in Nebulis.\n\nPublish it anyway?", "Nebulis", StdIcon_Question, StdButton_Yes, StdButton_No);
         if (linear.execute() !== StdButton_Yes) return;
      }

      var objId = this.selectedObject.id || this.selectedObject.name;
      var title = this.publishTitleEdit.text.trim();
      var asTiff = this.publishFormatCombo.currentItem === 1;
      var dates = [];
      for (var i = 0; i < this.publishNightsTree.numberOfChildren; ++i) {
         var node = this.publishNightsTree.child(i);
         if (node.checked) dates.push(node.text(0));
      }
      dates.sort();

      var file = null;
      var box = null;
      this.publishButton.enabled = false;
      try {
         this.log("Exporting " + view.id + " as " + (asTiff ? "TIFF 16-bit" : "JPEG") + "...");
         file = this.exportImageForUpload(view, asTiff);
         this.log("Uploading " + formatBytes(getFileSize(file)) + " to " + (this.selectedObject.name || objId) +
                  (dates.length > 0 ? " (" + dates.join(", ") + ")" : "") + "...");
         var runId = dates.length > 1 ? this.client.createProcessingRun(objId, dates, title) : null;
         // Several nights: filed under the last one and tied to all of them, as the web app does.
         this.client.uploadProcessedImage(objId, dates.length > 0 ? dates[dates.length - 1] : null, file, title, runId);
         this.log("Published " + view.id + " to Nebulis.");
         var status = "";
         if (this.markProcessedCheck.checked && this.markProcessedCheck.enabled) {
            try {
               this.client.setProcessingStatus(objId, "processed");
               this.selectedObject.processingStatus = "processed";
               status = "\n\nThe object is now marked Processed.";
            } catch (stErr) {
               status = "\n\nThe status could not be changed: " + stErr.message;
            }
         }
         box = new MessageBox("Published \"" + view.id + "\" to " + (this.selectedObject.name || objId) + " in Nebulis" +
                              (dates.length > 0 ? ", for " + dates.join(", ") : "") + "." + status,
                              "Nebulis", StdIcon_Information, StdButton_Ok);
      } catch (err) {
         var msg = err.code === "FORBIDDEN"
            ? "Publishing needs an admin API key, and the key in the connector's Settings is a viewer key (read-only).\n\n" +
              "Signed in to Nebulis as an admin, create a key in Settings → API keys, then paste it in ⚙ Settings here."
            : "Publishing failed: " + err.message;
         this.log(msg.split("\n")[0]);
         box = new MessageBox(msg, "Nebulis Error", StdIcon_Error, StdButton_Ok);
      } finally {
         if (file && File.exists(file)) File.remove(file);
         this.publishButton.enabled = true;
         this.refreshPublishChoices();
      }
      if (box) box.execute();
   };

   this.uploadLocalProjectFile = function() {
      if (!this.selectedObject) {
         (new MessageBox("Please select an object first.", "Nebulis", StdIcon_Warning, StdButton_Ok)).execute();
         return;
      }

      var objId = this.selectedObject.id || this.selectedObject.name;
      var ofd = new OpenFileDialog;
      ofd.caption = "Select File to Upload to Nebulis Project";
      ofd.filters = [
         ["PixInsight project files (*.zip, *.xpsm, *.pxiproject)", "*.zip;*.xpsm;*.pxiproject"],
         ["All files", "*.*"]
      ];

      if (ofd.execute()) {
         var filePath = ofd.fileName;
         try {
            var fileName = File.extractName(filePath) + File.extractExtension(filePath);
            this.log("Uploading " + fileName + " (" + getFileSize(filePath) + " bytes)...");
            processUIMessages();
            this.client.uploadProjectArchive(objId, filePath, fileName);
            this.log("Uploaded " + fileName + " to Nebulis.");
            this.loadProcessingProject();

            (new MessageBox("File uploaded to this object's project archives in Nebulis.", "Nebulis", StdIcon_Information, StdButton_Ok)).execute();
         } catch (err) {
            this.log("Upload failed: " + err.message);
            (new MessageBox("Upload failed: " + err.message, "Nebulis Error", StdIcon_Error, StdButton_Ok)).execute();
         }
      }
   };
}
}
: function NebulisDialogMock() {};

// ----------------------------------------------------------------------------
// Script Entry Point
// ----------------------------------------------------------------------------

/**
 * Initializes and executes the Nebulis Connector interactive dialog.
 */
function main() {
   console.show();
   console.writeln("<b>Nebulis Connector v" + NEBULIS_VERSION + " initialized.</b>");

   var client = new NebulisClient(nebulisConfig);
   var dialog = new NebulisDialog(client);

   dialog.loadLogo();
   // Auto-load library data on opening dialog
   dialog.loadLibraryData();

   dialog.execute();
}

// Check if running directly in PixInsight script engine
if (typeof PixInsight !== "undefined" || typeof Dialog !== "undefined") {
   main();
}

// Export for automated testing / headless environments
if (typeof module !== "undefined" && module.exports) {
   module.exports = {
      NebulisSettings: NebulisSettings,
      NebulisClient: NebulisClient,
      sessionFilterText: sessionFilterText,
      objectMatchesSearch: objectMatchesSearch,
      serverBaseUrl: serverBaseUrl,
      calibrationBundlesFor: calibrationBundlesFor,
      formatIntegration: formatIntegration,
      formatBytes: formatBytes,
      formatDuration: formatDuration,
      progressText: progressText,
      calibrationSetId: calibrationSetId,
      svgForQt: svgForQt,
      filtersOfSessions: filtersOfSessions,
      subframeLocalPath: subframeLocalPath,
      planSubframeFiles: planSubframeFiles,
      downloadedNights: downloadedNights,
      powershellEncoded: powershellEncoded,
      discoveryCommands: discoveryCommands,
      parseDiscoveryReplies: parseDiscoveryReplies,
      DSOThumbnailControl: DSOThumbnailControl,
      NebulisProgressBar: NebulisProgressBar,
      NebulisSettingsDialog: NebulisSettingsDialog,
      NebulisDialog: NebulisDialog,
      keepSelection: keepSelection,
      thumbnailCacheName: thumbnailCacheName,
      objectFolderName: objectFolderName
   };
}
