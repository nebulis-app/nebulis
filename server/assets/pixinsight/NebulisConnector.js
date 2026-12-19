// ----------------------------------------------------------------------------
// Nebulis Astrophotography Connector for PixInsight
// ----------------------------------------------------------------------------
// File: NebulisConnector.js (the dialog; NebulisCore.js holds the client and helpers)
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
#include <pjsr/UndoFlag.jsh>
#include <pjsr/DataType.jsh>

// The settings, the API client and the helpers: everything that opens no window.
#include "NebulisCore.js"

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

           // Lights this computer already reads in the library get a link instead of a copy (nebulis-app/nebulis#190).
           this.linkLibraryCheck = new CheckBox(this);
           this.linkLibraryCheck.text = "Link to the library's files when this computer can read them";
           this.linkLibraryCheck.checked = nebulisConfig.linkLibraryFiles;
           this.linkLibraryCheck.toolTip = "<p>When the Nebulis library is also a drive or a network share here, each light found " +
              "in it at the right size gets a link in the lights folder instead of a copy: no transfer, no second copy.</p>" +
              "<p>A light whose FILTER or IMAGETYP Nebulis corrects is still downloaded, so WBPP groups it right. " +
              "Nothing is ever written to the library. On Windows, links to a network share need Developer Mode.</p>";
           this.linkLibraryCheck.onCheck = function(checked) {
              self.libraryDirEdit.enabled = checked;
              self.browseLibraryDirButton.enabled = checked;
           };

           var libraryDirLabel = new Label(this);
           libraryDirLabel.text = "The Nebulis library on this computer (the folder holding one folder per object):";

           this.libraryDirEdit = new Edit(this);
           this.libraryDirEdit.text = nebulisConfig.libraryLocalDir;
           this.libraryDirEdit.enabled = nebulisConfig.linkLibraryFiles;
           this.libraryDirEdit.toolTip = "For example H:\\astro or /Volumes/astro. It stays on this computer.";

           this.browseLibraryDirButton = new PushButton(this);
           this.browseLibraryDirButton.text = "Browse...";
           this.browseLibraryDirButton.enabled = nebulisConfig.linkLibraryFiles;
           this.browseLibraryDirButton.onClick = function() {
              var gfd = new GetDirectoryDialog;
              gfd.caption = "Select the Nebulis library on this computer";
              gfd.initialPath = self.libraryDirEdit.text;
              if (gfd.execute()) {
                 self.libraryDirEdit.text = gfd.directory;
              }
           };

           var libraryDirRow = new HorizontalSizer;
           libraryDirRow.spacing = 6;
           libraryDirRow.add(this.libraryDirEdit, 100);
           libraryDirRow.add(this.browseLibraryDirButton);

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
           dirSizer.add(this.linkLibraryCheck);
           dirSizer.add(libraryDirLabel);
           dirSizer.add(libraryDirRow);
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
                    this.connStatusLabel.text = API_KEY_REJECTED;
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
              nebulisConfig.libraryLocalDir = this.libraryDirEdit.text.trim();
              nebulisConfig.linkLibraryFiles = this.linkLibraryCheck.checked && nebulisConfig.libraryLocalDir.length > 0;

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

/**
 * The connector's own help: one topic at a time, picked in the list on the left (CONNECTOR_HELP in NebulisCore.js).
 * Nebulis's Help page keeps the pictures; its address is at the bottom, to copy into a browser.
 *
 * @constructor
 * @extends {Dialog}
 */
var NebulisHelpDialog = (typeof Dialog !== "undefined")
   ? class NebulisHelpDialog extends Dialog {
        constructor() {
           super();
           this.restyle();

           var self = this;
           this.windowTitle = "Nebulis Connector Help";
           this.userResizable = true;
           this.setScaledMinSize(780, 540);

           var header = new Control(this);
           header.backgroundColor = NEBULIS_COLORS.night;
           header.styleSheet = "QWidget { background-color: " + NEBULIS_COLORS.nightCss + "; }";

           var titleLabel = new Label(header);
           titleLabel.useRichText = true;
           titleLabel.text = "<b>Nebulis</b> <span style='color: " + NEBULIS_COLORS.mistCss + ";'>Help</span>";
           titleLabel.styleSheet = "font-size: 13pt; color: " + NEBULIS_COLORS.amberCss + ";";

           var subLabel = new Label(header);
           subLabel.text = "How to use the connector, one part at a time.";
           subLabel.styleSheet = "font-size: 9pt; color: " + NEBULIS_COLORS.slateCss + ";";

           var headerSizer = new VerticalSizer;
           headerSizer.margin = 10;
           headerSizer.spacing = 2;
           headerSizer.add(titleLabel);
           headerSizer.add(subLabel);
           header.sizer = headerSizer;

           this.topicTree = new TreeBox(this);
           this.topicTree.headerVisible = false;
           this.topicTree.numberOfColumns = 1;
           this.topicTree.rootDecoration = false;
           this.topicTree.setScaledMinWidth(190);
           this.topicTree.setScaledMaxWidth(230);
           for (var i = 0; i < CONNECTOR_HELP.length; ++i) {
              var node = new TreeBoxNode(this.topicTree);
              node.setText(0, CONNECTOR_HELP[i].title);
              node.index = i;
           }

           this.topicLabel = new Label(this);
           this.topicLabel.useRichText = true;
           this.topicLabel.wordWrapping = true;
           this.topicLabel.margin = 8;
           this.topicLabel.textAlignment = TextAlign_Left | TextAlign_Top;

           this.topicTree.onCurrentNodeUpdated = function() {
              var node = self.topicTree.currentNode;
              if (node) self.showTopic(node.index);
           };

           var body = new HorizontalSizer;
           body.spacing = 8;
           body.add(this.topicTree);
           body.add(this.topicLabel, 100);

           var linkLabel = new Label(this);
           linkLabel.text = "With pictures, in Nebulis:";
           linkLabel.textAlignment = TextAlign_Right | TextAlign_VertCenter;

           this.helpUrlEdit = new Edit(this);
           this.helpUrlEdit.readOnly = true;
           this.helpUrlEdit.text = connectorHelpUrl(nebulisConfig.serverUrl);
           this.helpUrlEdit.toolTip = "Nebulis's Help page for the connector: copy it into a browser";

           this.closeHelpButton = new PushButton(this);
           this.closeHelpButton.text = "Close";
           this.closeHelpButton.onClick = function() {
              self.ok();
           };

           var bottom = new HorizontalSizer;
           bottom.spacing = 6;
           bottom.add(linkLabel);
           bottom.add(this.helpUrlEdit, 100);
           bottom.addSpacing(12);
           bottom.add(this.closeHelpButton);

           this.sizer = new VerticalSizer;
           this.sizer.margin = 8;
           this.sizer.spacing = 8;
           this.sizer.add(header);
           this.sizer.add(body, 100);
           this.sizer.add(bottom);

           this.showTopic(0);
           if (this.topicTree.numberOfChildren > 0) this.topicTree.currentNode = this.topicTree.child(0);
        }

        showTopic(index) {
           var topic = CONNECTOR_HELP[index];
           if (topic) this.topicLabel.text = "<h3>" + topic.title + "</h3>" + topic.html;
        }
     }
   : function NebulisHelpDialogMock() {};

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

   this.helpToolButton = new ToolButton(this.headerControl);
   this.helpToolButton.text = "? Help";
   this.helpToolButton.styleSheet = "color: " + NEBULIS_COLORS.mistCss + ";";
   this.helpToolButton.toolTip = "How to use the connector";
   this.helpToolButton.onClick = function() {
      self.openHelpDialog();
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
   headerSizer.add(this.helpToolButton);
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

   // Every object downloaded here, its nights after the last one on disk (jjmartres/nebulis#98).
   this.fetchNewButton = new PushButton(this);
   this.fetchNewButton.text = "Fetch new nights";
   this.fetchNewButton.toolTip = "For every object downloaded here, download the nights taken since its last night on disk, " +
                                 "with every filter and, when ticked, the matching calibration. It asks first.";
   this.fetchNewButton.onClick = function() {
      if (self.downloading) {
         self.stopRequested = true;
         self.fetchNewButton.text = "Stopping...";
         return;
      }
      self.fetchNewNights();
   };

   var searchSizer = new HorizontalSizer;
   searchSizer.spacing = 8;
   searchSizer.add(this.searchLabel);
   searchSizer.add(this.searchEdit, 100);
   searchSizer.add(this.fetchNewButton);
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

   // The object's folders, for WBPP's + Directory: on the clipboard, or in the file manager (jjmartres/nebulis#102).
   // Under the object's details, where Local Lights shows: the window cannot grow, so the row under the lists stays one row.
   this.copyPathButton = new PushButton(this);
   this.copyPathButton.text = "Copy path";
   this.copyPathButton.toolTip = "Put the lights folder on the clipboard, to paste in WBPP's + Directory";
   this.copyPathButton.onClick = function() {
      self.copyDestination();
   };
   this.showFolderButton = new PushButton(this);
   this.showFolderButton.text = "Show folder";
   this.showFolderButton.toolTip = "Open the object's folder in Finder, Explorer or your file manager";
   this.showFolderButton.onClick = function() {
      self.showDestination();
   };

   var folderButtonsSizer = new HorizontalSizer;
   folderButtonsSizer.spacing = 6;
   folderButtonsSizer.add(this.copyPathButton);
   folderButtonsSizer.add(this.showFolderButton);
   folderButtonsSizer.addStretch();

   var infoSizer = new VerticalSizer;
   infoSizer.spacing = 4;
   infoSizer.add(this.infoBox, 100);
   infoSizer.add(folderButtonsSizer);

   var detailInnerSizer = new HorizontalSizer;
   detailInnerSizer.spacing = 8;
   detailInnerSizer.margin = 4;
   detailInnerSizer.add(this.dsoThumbnail);
   detailInnerSizer.add(infoSizer, 100);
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
   this.filterTree.onNodeUpdated = function() {
      self.scheduleDownloadSize();
   };

   this.keptOnlyCheck = new CheckBox(this);
   this.keptOnlyCheck.text = "Kept sub-frames only";
   this.keptOnlyCheck.checked = true;
   this.keptOnlyCheck.toolTip = "Leave out the sub-frames rejected in Nebulis (your own reject, or graded bad by Frame Analysis). " +
                                "Frames not measured yet are kept.";
   // What counts as downloaded depends on it: the rejected frames are in the list or not.
   this.keptOnlyCheck.onCheck = function() {
      self.markDownloadedNights(false);
      self.scheduleDownloadSize();
   };

   this.zipCheck = new CheckBox(this);
   this.zipCheck.text = "As one zip (built on the server)";
   this.zipCheck.checked = false;
   this.zipCheck.toolTip = "Download one zip and unpack it, as before. Off: one file at a time, skipping the files " +
                           "already in the lights folder and resuming a cut transfer.";
   this.zipCheck.onCheck = function() {
      self.scheduleDownloadSize();
   };

   this.calibrationCheck = new CheckBox(this);
   this.calibrationCheck.text = "With matching darks, flats and bias";
   this.calibrationCheck.checked = nebulisConfig.autoMatchCalibrations !== false;
   this.calibrationCheck.toolTip = "Also download the calibration sets Nebulis matches to these lights (the same choice as " +
                                   "Export for stacking in the web app), into the calibrations folder.";
   this.calibrationCheck.onCheck = function(checked) {
      nebulisConfig.autoMatchCalibrations = checked;
      try { nebulisConfig.save(); } catch (e) { /* kept for this session only */ }
      self.scheduleDownloadSize();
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

   // How much the ticks will bring, and the room on the disk (jjmartres/nebulis#99).
   this.downloadSizeLabel = new Label(this);
   this.downloadSizeLabel.wordWrapping = true;
   this.downloadSizeLabel.text = "";
   this.downloadSizeLabel.toolTip = "What the ticked nights and filters will bring, without the files already in the lights folder, " +
                                    "and the room left on the disk they go to";
   this.downloadEstimate = null;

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

   // The size line goes under the destination, next to Download: in the options column it took the height the
   // nights list and the Tick buttons need, and they ran into each other.

   var whereSizer = new VerticalSizer;
   whereSizer.spacing = 2;
   whereSizer.add(this.pathPreviewLabel);
   whereSizer.add(this.downloadSizeLabel);

   var actionSizer = new HorizontalSizer;
   actionSizer.spacing = 8;
   actionSizer.add(whereSizer, 100);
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
   /** Where the Calibration Library tab puts its downloads, as Settings names it. */
   this.calibrationsDir = function() {
      return nebulisConfig.getResolvedCalibrationsDir(self.selectedObject ? objectFolderName(self.selectedObject) : "Target");
   };
   this.updateCalPathPreview = function() {
      var calPath = self.calibrationsDir();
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
   this.publishNightsTree.toolTip = "The picture shows under these nights in Nebulis. None ticked: under the object only. " +
                                    "Ticked at first: the nights downloaded into the object's folder.";
   // A tick changed by hand stays, whatever the Library tab or a download does next.
   this.publishByHand = { objectId: null, ticks: {} };
   this.publishNightsTree.onNodeUpdated = function(node) {
      if (self.fillingPublishNights || !node) return;
      self.publishByHand.ticks[node.text(0)] = node.checked;
   };

   this.markProcessedCheck = new CheckBox(this);
   this.markProcessedCheck.text = "Mark the object as Processed";
   this.markProcessedCheck.toolTip = "Set the object's status to Processed in Nebulis, as the web app offers after an upload";

   // The processes applied to the picture, as its notes in Nebulis (jjmartres/nebulis#101).
   this.publishHistoryCheck = new CheckBox(this);
   this.publishHistoryCheck.text = "With its processing history";
   this.publishHistoryCheck.checked = nebulisConfig.publishHistory !== false;
   this.publishHistoryCheck.toolTip = "Send the processes applied to the picture, in order, as its notes in Nebulis: " +
                                      "the picture's details show how it was made";
   this.publishHistoryCheck.onCheck = function(checked) {
      nebulisConfig.publishHistory = checked;
      try { nebulisConfig.save(); } catch (e) { /* kept for this session only */ }
   };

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
   // Both ticks on one row: the window does not grow, and a row more squeezed the nights list.
   var publishChecks = new HorizontalSizer;
   publishChecks.spacing = 12;
   publishChecks.add(this.markProcessedCheck);
   publishChecks.add(this.publishHistoryCheck);
   publishChecks.addStretch();
   publishSide.add(publishChecks);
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
   var progressOwner = this;
   this.progress = new DownloadProgress(function(view) {
      progressOwner.progressBar.setProgress(view.fraction, view.text);
      processUIMessages();
   }, function() {
      progressOwner.progressBar.visible = true;
   }, function() {
      progressOwner.progressBar.visible = false;
   });

   this.openHelpDialog = function() {
      (new NebulisHelpDialog()).execute();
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
            this.connStatusLabel.text = API_KEY_REJECTED;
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
         if (prev.calGroup) this.calChecked[calibrationRowId(prev.calGroup)] = prev.checked;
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
         groupNode.checked = !!(this.calChecked && this.calChecked[calibrationRowId(grp)]);
         groupNode.setText(0, grp.name || grp.typeLabel);
         groupNode.setText(1, grp.typeLabel || grp.frameType);
         groupNode.setText(2, grp.scopeLabel || "Default");
         groupNode.setText(3, linkedDisplay);
         groupNode.setText(4, calibrationExposureText(grp.exposure) + " | Bin " + grp.binning + " | Gain " + (grp.gain !== null ? grp.gain : "-"));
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
               var expStr = calibrationExposureText((file.info && file.info.exposureSec !== undefined) ? file.info.exposureSec : grp.exposure);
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
         if (node.calGroup) this.calChecked[calibrationRowId(node.calGroup)] = checked;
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
         var match = calibrationBundlesFor(this.client.fetchStackingPlan(objId, pick.dates, !pick.keptOnly),
                                           this.client.planFilters(objId, pick));
         this.calChecked = {};
         // A set of flats of several filters is one row per filter: only the plan's share is ticked.
         for (var b = 0; b < match.bundles.length; ++b) {
            var rowIds = calibrationRowIdsOf(match.bundles[b]);
            for (var r = 0; r < rowIds.length; ++r) this.calChecked[rowIds[r]] = true;
         }
         var ticked = 0;
         for (var i = 0; i < this.allCalTree.numberOfChildren; ++i) {
            var node = this.allCalTree.child(i);
            if (!node.calGroup) continue;
            node.checked = !!this.calChecked[calibrationRowId(node.calGroup)];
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
      // The tab shows this folder under the list; Settings is where it changes (there is no field for it here).
      var destDir = this.calibrationsDir();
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
            // A row of one filter's flats downloads that share only; a whole set, all of it.
            var linkData = this.client.requestCalibrationDownloadLink(grp.scope, grp.folderName, grp.key, grp.share || null);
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
         if (typeof node.setToolTip === "function") node.setToolTip(0, objectToolTip(obj));
         node.setText(1, constel);
         node.setText(2, type);
         node.setText(3, String(obj.sessionCount !== undefined ? obj.sessionCount : (obj.sessions ? obj.sessions.length : 1)));
         // Filled in when the object is selected (see onObjectSelected): the list does not carry it.
         node.setText(4, obj.totalExposure ? formatIntegration(obj.totalExposure) : "");
      }
      this.fitObjectNameColumn();
   };

   /**
    * Names showed cut ("Cresc…ebula", "SH2-1…"), so objects that start alike looked the same: fit the
    * column to the longest name, but leave the other columns at least half of the list.
    */
   this.fitObjectNameColumn = function() {
      var tree = this.objectTree;
      if (typeof tree.adjustColumnWidthToContents !== "function") return;
      tree.adjustColumnWidthToContents(0);
      var max = Math.round(tree.width * 0.5);
      if (max > 0 && typeof tree.columnWidth === "function" && tree.columnWidth(0) > max) tree.setColumnWidth(0, max);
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
            // Linked without "Include sub-frames", a night has no lights to download: say so on its row.
            sNode.subframeText = String(subframeCount) + (subframeCount === 0 ? "  · none in the library" : "");
            sNode.setText(2, sNode.subframeText);
            if (subframeCount === 0 && typeof sNode.setToolTip === "function") {
               sNode.setToolTip(2, "This night has no sub-frames in the library: link or import its folder again with sub-frames.");
            }

            // Col 3: Camera / Telescope Rig
            // A linked folder's nights carry no telescope: "-", not a made-up name.
            var rigStr = sess.telescopeName || sess.telescope || (sess.equipment && (sess.equipment.telescope || sess.equipment.camera)) || sess.camera || "-";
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
      return unzipInto(zipPath, destDir);
   };

   /** The ticked nights' sessions. */
   /** Where the selected object's lights go: the same folder the download writes to. */
   this.lightsDirOf = function(obj) {
      return nebulisConfig.getResolvedLightsDir(this.folderNameOf(obj));
   };

   this.folderNameOf = function(obj) {
      return objectFolderName(obj);
   };

   /** The lights folder, as Destination shows it, on the clipboard. */
   this.copyDestination = function() {
      var path = this.selectedObject ? this.lightsDirOf(this.selectedObject) : nebulisConfig.getResolvedLightsDir("Target");
      var copy = copyToClipboard(path);
      if (copy.ok) {
         this.log("Copied to the clipboard: " + path);
      } else {
         this.log("Could not reach the clipboard here (platform " + (copy.platform || "?") + ": " + copy.tried.join("; ") +
                  "). The lights folder is: " + path);
      }
   };

   /** The object's folder (lights, calibrations, one RIG_ folder each) in the file manager. */
   this.showDestination = function() {
      var folder = this.selectedObject ? objectFolders(nebulisConfig, this.selectedObject).workspace : nebulisConfig.downloadDir;
      var shown = revealFolder(folder);
      if (!shown.ok) {
         this.log("Could not open a file manager here (platform " + (shown.platform || "?") + ": " + shown.why + "). The folder is: " + folder);
      } else if (shown.folder !== folder) {
         this.log("Nothing downloaded yet for this object: showing " + shown.folder);
      }
   };

   /**
    * The lights folder of a rig (`file.rig`): `<object>/<RIG_…>/lights` when the object was shot
    * through several rigs, the usual lights folder otherwise. Each rig's folder runs in WBPP alone.
    */
   this.rigLightsDirs = function(obj) {
      return objectFolders(nebulisConfig, obj).lights;
   };

   /** The calibrations folder of a rig, the same way: `<object>/<RIG_…>/calibrations`, or `<shared folder>/<RIG_…>`. */
   this.rigCalibrationDirs = function(obj) {
      return objectFolders(nebulisConfig, obj).calibrations;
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
            node.setToolTip(2, node.downloaded ? "Every sub-frame of this night is in the lights folder already"
                               : (node.session.subFrameCount === 0
                                  ? "This night has no sub-frames in the library: link or import its folder again with sub-frames." : ""));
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
      this.scheduleDownloadSize();
   };

   /**
    * Counts the download again a moment after the last tick, so ticking ten nights asks the server once.
    * Without a Timer (an old PixInsight) it counts at once.
    */
   this.scheduleDownloadSize = function() {
      this.downloadEstimate = null;
      if (this.downloading) return;
      if (typeof Timer === "undefined") {
         this.updateDownloadSize();
         return;
      }
      if (!this.sizeTimer) {
         this.sizeTimer = new Timer;
         this.sizeTimer.interval = 0.7;
         this.sizeTimer.periodic = false;
         this.sizeTimer.onTimeout = function() {
            self.updateDownloadSize();
         };
      }
      this.sizeTimer.stop();
      this.downloadSizeLabel.text = this.selectedObject && this.downloadPick() ? "Counting..." : "";
      this.downloadSizeLabel.styleSheet = "";
      this.sizeTimer.start();
   };

   /** The size line for the ticks as they are now. Returns the estimate, or null when nothing is ticked or the count failed. */
   this.updateDownloadSize = function() {
      var pick = this.selectedObject ? this.downloadPick() : null;
      if (!pick || this.downloading) {
         this.downloadSizeLabel.text = "";
         this.downloadSizeLabel.styleSheet = "";
         return null;
      }
      try {
         var est = estimateDownload(this.client, this.selectedObject, pick,
                                    { calibrations: this.calibrationCheck.checked, asZip: this.zipCheck.checked,
                                      sessions: this.currentSessions });
         var line = downloadSizeText(est);
         this.downloadSizeLabel.text = line.text;
         this.downloadSizeLabel.styleSheet = line.warn ? "color: red;" : "";
         this.downloadEstimate = est;
         return est;
      } catch (e) {
         this.downloadSizeLabel.text = "Could not count the download: " + e.message;
         this.downloadSizeLabel.styleSheet = "";
         return null;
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
      // Not enough room: say so before the disk fills halfway through.
      if (this.sizeTimer) this.sizeTimer.stop();
      var est = this.downloadEstimate || this.updateDownloadSize();
      if (est && est.enough === false) {
         var line = downloadSizeText(est);
         var answer = (new MessageBox(line.text + "\n\nDownload anyway?", "Nebulis", StdIcon_Warning, StdButton_Yes, StdButton_No)).execute();
         if (answer !== StdButton_Yes) return;
      }

      var dialog = this;
      var obj = this.selectedObject;
      this.downloading = true;
      this.stopRequested = false;
      var buttonText = this.downloadButton.text;
      this.downloadButton.text = "Stop";
      this.progress.begin();
      // The message comes up once the button is back to Download: shown inside the try, it said Stop until OK.
      var resultBox = null;
      try {
         // The same run as NebulisAPI.download (NebulisCore.js), so the dialog and scripts cannot drift.
         var r = runDownload(this.client, obj, pick,
            { calibrations: this.calibrationCheck.checked, asZip: this.zipCheck.checked },
            {
               log: function(text) { dialog.log(text); },
               progress: this.progress,
               isCancelled: function() { return dialog.stopRequested; },
               parallel: nebulisConfig.parallelDownloads,
               packing: function(done, total) {
                  dialog.progressBar.setProgress(total > 0 ? done / total : 0, "Server is packing sub-frames: " + done + " / " + total);
               }
            });

         var calSummary = "";
         if (r.calibrationError) {
            calSummary = "\n\nCalibration frames could not be fetched: " + r.calibrationError;
         } else if (r.calibration) {
            calSummary = "\n\n" + calibrationSummaryText(r.calibration, r.issues) +
                         (r.calibrationByRig ? "\n• Calibrations saved in each rig's folder." : "\n• Calibrations saved to:\n  " + r.calibrationsFolder);
         }

         var rigNames = [];
         for (var rg = 0; rg < r.rigs.length; ++rg) rigNames.push(r.rigs[rg].rig);
         var whereTo = rigNames.length > 1
            ? "• Lights saved in one folder per rig, under:\n  " + r.folder + "\n  (" + rigNames.join(", ") + "): run WBPP on each apart."
            : "• Lights saved to:\n  " + r.lightsFolder;
         // WBPP cannot be opened with files from a script (see docs/PIXINSIGHT.md): say what to do there.
         // + Directory adds a folder's tree: not the object folder, which also holds processing_project.
         var next = r.stopped ? "" : (rigNames.length > 1
            ? "\n\nNext, in WBPP, one rig at a time: + Directory with that RIG_ folder's lights, then its calibrations."
            : "\n\nNext, in WBPP: + Directory with the lights folder" + (r.calibration ? ", then the calibrations folder." : ".")) +
            (r.stopped ? "" : rigNames.length > 1
               ? " Show folder, under the object's details, opens the object's folder."
               : " Copy path, under the object's details, puts the lights folder on the clipboard.");
         var summaryMsg = lightsSummaryText(r.lights) + "\n\n" +
                          "• Target Object: " + r.object.name + "\n" +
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
      this.scheduleDownloadSize();
      processUIMessages();
      if (resultBox) resultBox.execute();
   };

   /**
    * Fetch new nights: finds the nights each object downloaded here is missing since its last night on disk,
    * says what it found and asks, then downloads them one object after the other (jjmartres/nebulis#98).
    */
   this.fetchNewNights = function() {
      if (this.downloading) return;
      if (!this.allObjects || this.allObjects.length === 0) {
         (new MessageBox("No object loaded: connect to Nebulis first (Refresh).", "Nebulis", StdIcon_Warning, StdButton_Ok)).execute();
         return;
      }
      if (this.sizeTimer) this.sizeTimer.stop();
      var dialog = this;
      var keptOnly = this.keptOnlyCheck.checked;
      this.log("Looking for new nights in " + this.allObjects.length + " object(s)...");
      this.progressBar.setProgress(0, "Looking for new nights...");
      processUIMessages();
      var plan;
      try {
         plan = planNewNights(this.client, this.allObjects, { keptOnly: keptOnly });
      } catch (err) {
         this.log("Could not look for new nights: " + err.message);
         (new MessageBox("Could not look for new nights: " + err.message, "Nebulis Error", StdIcon_Error, StdButton_Ok)).execute();
         return;
      } finally {
         this.progressBar.setProgress(0, "");
      }
      var text = newNightsPlanText(plan);
      this.log(text);
      if (plan.objects.length === 0) {
         (new MessageBox(text, "Nebulis", StdIcon_Information, StdButton_Ok)).execute();
         return;
      }
      var room = freeDiskSpace(nebulisConfig.downloadDir);
      if (room && room.free < plan.bytes) {
         text += "\n\nNot enough room on " + room.volume + ": " + formatBytes(plan.bytes) + " needed, " + formatBytes(room.free) + " free.";
      }
      var answer = (new MessageBox(text + "\n\nDownload them?", "Nebulis", StdIcon_Question, StdButton_Yes, StdButton_No)).execute();
      if (answer !== StdButton_Yes) return;

      this.downloading = true;
      this.stopRequested = false;
      var buttonText = this.fetchNewButton.text;
      this.fetchNewButton.text = "Stop";
      this.progress.begin();
      var resultBox = null;
      try {
         var run = runNewNights(this.client, plan, { keptOnly: keptOnly, calibrations: this.calibrationCheck.checked }, {
            log: function(line) { dialog.log(line); },
            progress: this.progress,
            isCancelled: function() { return dialog.stopRequested; },
            parallel: nebulisConfig.parallelDownloads
         });
         var summary = newNightsSummaryText(run);
         this.log(summary);
         resultBox = new MessageBox(summary, "Nebulis", StdIcon_Information, StdButton_Ok);
      } catch (err) {
         this.log("Fetch new nights failed: " + err.message);
         resultBox = new MessageBox("Fetch new nights failed: " + err.message, "Nebulis Error", StdIcon_Error, StdButton_Ok);
      } finally {
         this.downloading = false;
         this.stopRequested = false;
         this.fetchNewButton.text = buttonText;
         this.progress.end();
      }
      // The selected object's nights may be among them: they now show as downloaded.
      if (this.selectedObject) this.markDownloadedNights(false);
      this.scheduleDownloadSize();
      processUIMessages();
      if (resultBox) resultBox.execute();
   };

   /** A project file to the object's archives, in parts from 64 MB up (resumed if an earlier upload was cut), with the progress bar. */
   this.uploadProject = function(objId, filePath, title) {
      var dialog = this;
      this.progress.begin();
      try {
         this.client.uploadProjectArchive(objId, filePath, title,
            { hooks: { log: function(text) { dialog.log(text); }, progress: this.progress } });
      } catch (err) {
         throw uploadError(err);
      } finally {
         this.progress.end();
      }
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
            this.uploadProject(objId, filePath, relativeName);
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
    * What Publish works on: the active image window, the object's nights (the ones downloaded into its
    * folder come ticked, else the ones ticked for download; a tick changed by hand stays), and Processed
    * offered unless the object already is.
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

      var objId = this.selectedObject.id || this.selectedObject.name;
      if (this.publishByHand.objectId !== objId) this.publishByHand = { objectId: objId, ticks: {} };
      var ticked = this.checkedSessions();
      var tickedDates = [];
      for (var t = 0; t < ticked.length; ++t) tickedDates.push(ticked[t].date);
      var dates = [];
      var sessions = this.currentSessions || [];
      for (var i = 0; i < sessions.length; ++i) {
         if (sessions[i].date && dates.indexOf(sessions[i].date) < 0) dates.push(sessions[i].date);
      }
      var downloaded = [];
      try {
         downloaded = manifestNights(readTextFileUtf8(objectFolders(nebulisConfig, this.selectedObject).workspace + "/manifest.json"), objId);
      } catch (e) {
         downloaded = [];
      }
      var ticks = publishNightTicks(dates, downloaded, tickedDates, this.publishByHand.ticks);
      this.fillingPublishNights = true;
      try {
         this.publishNightsTree.clear();
         for (var n = 0; n < dates.length; ++n) {
            var node = new TreeBoxNode(this.publishNightsTree);
            node.checkable = true;
            node.setText(0, dates[n]);
            node.checked = ticks[dates[n]];
         }
      } finally {
         this.fillingPublishNights = false;
      }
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
      if (isLinearView(view)) {
         var linear = new MessageBox("\"" + view.id + "\" looks linear (not stretched yet): saved as a picture it will look almost black " +
                                     "in Nebulis.\n\nPublish it anyway?", "Nebulis", StdIcon_Question, StdButton_Yes, StdButton_No);
         if (linear.execute() !== StdButton_Yes) return;
      }

      // Solved, the picture says where it points: published to an object it does not show, it is likely the wrong row.
      var check = publishTargetCheck(this.selectedObject, viewSkyPosition(view));
      if (check.checked && !check.inField) {
         this.log(check.text);
         var other = new MessageBox(check.text + "\n\nPublish it to " + (this.selectedObject.name || this.selectedObject.id) + " anyway?",
                                    "Nebulis", StdIcon_Warning, StdButton_Yes, StdButton_No);
         if (other.execute() !== StdButton_Yes) return;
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

      var dialog = this;
      var box = null;
      this.publishButton.enabled = false;
      this.progress.begin();
      try {
         // The same run as NebulisAPI.publish (NebulisCore.js).
         var r = runPublish(this.client, this.selectedObject, view,
            { title: title, nights: dates, format: asTiff ? "tiff" : "jpeg", allowLinear: true, allowOtherObject: true,
              markProcessed: this.markProcessedCheck.checked && this.markProcessedCheck.enabled,
              history: this.publishHistoryCheck.checked },
            { log: function(text) { dialog.log(text); }, progress: this.progress });
         var status = "";
         if (r.processed) {
            this.selectedObject.processingStatus = "processed";
            status = "\n\nThe object is now marked Processed.";
         } else if (r.processedError) {
            status = "\n\nThe status could not be changed: " + r.processedError;
         }
         box = new MessageBox("Published \"" + view.id + "\" to " + (this.selectedObject.name || objId) + " in Nebulis" +
                              (dates.length > 0 ? ", for " + dates.join(", ") : "") + "." + status,
                              "Nebulis", StdIcon_Information, StdButton_Ok);
      } catch (err) {
         var msg = err.code === "FORBIDDEN" ? err.message : "Publishing failed: " + err.message;
         this.log(msg.split("\n")[0]);
         box = new MessageBox(msg, "Nebulis Error", StdIcon_Error, StdButton_Ok);
      } finally {
         this.progress.end();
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
            this.uploadProject(objId, filePath, fileName);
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

// Export for automated testing: the tests load NebulisCore.js first, then this file.
if (typeof module !== "undefined" && module.exports) {
   module.exports.svgForQt = svgForQt;
   module.exports.DSOThumbnailControl = DSOThumbnailControl;
   module.exports.NebulisProgressBar = NebulisProgressBar;
   module.exports.NebulisSettingsDialog = NebulisSettingsDialog;
   module.exports.NebulisDialog = NebulisDialog;
}
