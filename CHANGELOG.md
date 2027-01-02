# Changelog
## Unreleased
### New
- **Projects board:** a Board tab on Projects shows every project in a column of the flow (Collecting, Ready to process, Processing, To review, To publish, Published, Paused), with New nights for data in no project yet. Cards move by themselves when a goal is reached, a picture is added, the project is finished or a picture is published; drag a card or pick its column for the rest. A published card with newer nights offers to reprocess. The board is the project's state: the Projects list and a project's page show the same column, and the page can change it; To publish and Published finish the project, an earlier column opens it again. Downloading the lights in PixInsight moves the object's projects to Processing, and a picture or a project file sent back moves them to To review. A picture filed under no night now shows in its object's projects, so it can be chosen as the final one and its publication counts. (thanks [@jjmartres](https://github.com/jjmartres))
- **Publish on AstroBin and Reddit:** the Share window gets a Publish tab that walks you through posting a picture on AstroBin and on r/astrophotography, within each site's rules. It prepares the full-size file without its place, the titles, the description, AstroBin's acquisition CSV and the details comment Reddit asks for, and opens each site's page with the title filled in. See **Help -> Gallery**. (thanks [@jjmartres](https://github.com/jjmartres))
- **How a picture was processed, per publication:** each published picture keeps its own processing notes, and the Publish guide lists them line by line in the AstroBin description and the Reddit comment. The PixInsight connector can send the processing written for a publication instead of the view's short history, and change the notes of a picture already published. (thanks [@jjmartres](https://github.com/jjmartres))
- **Where a picture was published:** paste the address of the AstroBin picture and of the Reddit post in the Publish guide, and Nebulis keeps them with the picture. The guide shows where and when it was published, with links to both, and the gallery marks published pictures: an AstroBin and a Reddit icon that open them, and the day it was first published in place of its night. See **Help -> Gallery**. (thanks [@jjmartres](https://github.com/jjmartres))
- **Publish guide names your filters:** the Reddit and AstroBin details call each filter by the gear it is linked to in the rig settings ("Askar ColourMagic D1 (Ha+Oiii)…" instead of the camera's "H"), and the Reddit title names the lines a dual-band filter passes ("Ha+OIII"). A filter's AstroBin number is saved on the filter in your gear, and a warning above the acquisition CSV names the filters still without one. See **Help -> Gallery**. (thanks [@jjmartres](https://github.com/jjmartres))

## 2.4.0 (350) - December 16th, 2026
### New
- **One Best list:** Planner, Explore, Best now and Plan My Night now share one ranking, which says why it picked each target and counts the frames you already have. Adjust it in **Settings -> Planner**.
- **Home page:** Nebulis now opens on a dashboard of widgets for tonight's sky, your targets, your telescope and your recent captures. Start from a ready-made one or make up to ten of your own. See **Help -> Home and dashboards**.
- **Projects:** group nights of an object into a picture you are working on, then review the frames, stack or export them, and track your goals. See **Help -> Projects**.
- **Stacking:** combine your sub-frames into one picture in Nebulis, with darks, flats, bias and satellite trail removal. See **Help -> Stacking**.
- **Process a picture:** turn a FITS stack into a finished picture and save it as a JPEG, PNG or TIFF. See **Help -> Process a picture**.
  - **Auto process:** a Natural or Vivid look in one click, tuned for a galaxy, a nebula or a star cluster.
  - **Gradients and noise:** removal is built in, and GraXpert is optional.
  - **Color:** remove a green cast, or match the stars to the Gaia catalog, which is looked up online.
  - **Detail:** sharpen objects and stars, bring out dust lanes, and lower haze.
  - **Stars:** shrink them in a crowded field. With StarNet, Auto process keeps them small by stretching them on their own.
  - **Snapshots:** save your settings, compare them, and process every stack of an object the same way.
- **Stack and process elsewhere:** turn off Nebulis's stacking or processing, and projects offer exports for PixInsight and Siril instead. See **Help -> Stacking**.
- **Albums and sharing:** collect pictures in albums, by hand or from rules, and share an album or an object as a link served by your own server. See **Help -> Albums** and **Help -> Sharing albums and links**.
- **Share a picture in four layouts:** choose Caption, Print, Details or Clean, at sizes for Instagram, AstroBin and paper. The place stays off unless you turn it on. See **Help -> Gallery**.
- **Books and printable pages:** print an object as a single page, or put many together as a book. See **Help -> Printable reports**. (thanks [@jjmartres](https://github.com/jjmartres))
  - **Complete books:** a cover, title page, contents, observing log, index and closing page.
  - **Your own design:** start from one of three styles, then change the whole book or a single page: layout, crop, captions, text, nights and sections.
  - **Print check:** a list of what to fix before you order.
  - **Preview:** see one page or two facing pages, with a mark on pictures that would print soft.
  - **For a book printer:** the back, spine and front print as one cover sheet.
- **Search from anywhere:** press ⌘K, or Ctrl+K on Windows and Linux, or the magnifier in the top bar to open an object, a night, a page or a setting, or to run an action. See **Help -> Quick answers**.
- **Retrospective:** a new tab in **Observations** that looks back on a year or any dates: hours, objects, best nights and nights lost to clouds. See **Help -> Retrospective**. (thanks [@jjmartres](https://github.com/jjmartres))
- **Send a plan to a DWARF 3:** send tonight's targets from the Planner and the DWARF shoots them on its own, even with Nebulis off. See **Help -> Planning for a DWARF 3**. (thanks [@tomansi](https://github.com/tomansi))
- **Native iOS push alerts:** get your server's alerts as push notifications in the updated Nebulis app, with buttons under them and optional Time Sensitive delivery. See **Help -> Alerts**.
- **Your sky over the nights:** see how bright your sky was on each night you imaged, what the full Moon costs you, and over a year whether it is getting brighter. See **Help -> Forecast**. (thanks [@jjmartres](https://github.com/jjmartres))
- **Ten years of clear nights:** see how often the next 30 nights and each month are clear at your site, and when an object is usually high under a clear sky. See **Help -> Forecast**. (thanks [@jjmartres](https://github.com/jjmartres))
- **Forecast reliability:** see which weather model gets the clouds right at your site, judged by your own frames, and what was forecast for a night you imaged. See **Help -> Forecast**. (thanks [@jjmartres](https://github.com/jjmartres))
- **Plugins:** let outside tools read Nebulis with their own key, limited to the permissions you approve. See **Help -> Plugins**. (thanks [@jjmartres](https://github.com/jjmartres))
- **New badge in the Library:** recently first-imaged objects get a New badge, a filter and a sort option. Set how long in **Settings -> Library**. (thanks [@jjmartres](https://github.com/jjmartres))
- **Polish and Brazilian Portuguese:** two new languages for the app and its alerts. (thanks [@jjmartres](https://github.com/jjmartres))

### Updated
- **Nights in Observations:** the total now counts every night on record, with or without pictures.
- **Summer nights up north:** nights that only reach a bright twilight now get a window and a narrowband score, and twilight lowers the night score.
- **More accurate cloud forecast:** cloud cover is now the average of six weather models, so Nebulis calls clear and cloudy hours right more often.
- **Night score:** it now follows cloud, haze, upper wind and moonlight while the Moon is up, so cloudy and full-Moon nights score lower. Seeing is no longer counted.
- **Sky Forecast page:** split into **Tonight**, **Nights ahead**, **My site** and **Sky events**. It says when tonight is clear, whether the weather models agree, and how many clear hours each night ahead has. (thanks [@jjmartres](https://github.com/jjmartres))
- **Catalog magnitudes:** every magnitude is now visual, not blue, so many galaxies read a little brighter than before.
- **Navigation:** Gallery is now a tab of **Library**, Catalogs is a tab of **Explore**, and Explore comes before Forecast and Planner unless you arranged the menu yourself. Old links still work.
- **First start:** a new account opens on Home, with a short setup card if you skipped the location or telescope. The release notes and tour no longer open by themselves.
- **Find device in setup:** the telescope step can now look for your Seestar, ASIAIR or DWARF on the network.
- **Search in Help:** find a guide by any word in it, and go straight to that part. Press / to start typing.
- **Help on backups:** a new guide shows how to copy everything, move Nebulis to a new computer, and upgrade. See **Help -> Back up and upgrade**.
- **Settings on a phone or tablet:** every settings page is in one grouped list, a tap away, instead of a row of tabs to swipe through.
- **Object page:** larger pictures, above all finished ones, with their nights and integration time. Cards show projects, goals, the next good night and the facts, and the banner is tidier.
- **Night page:** one button names the night's next step, arrows go to the object's other nights, and cards show frames, projects and setup beside larger pictures.
- **Change image:** your processed pictures come first when you pick an object's picture.
- **Reference picture label:** an object's page says so when its picture is a catalog photo, not one of yours.
- **Library links:** search, filters, sort and layout are kept in the address, so a filtered library can be bookmarked or shared.
- **Best months:** a target's card in the Planner shows its altitude through the year and its best months. A month now needs at least half the usable hours of the best one. (thanks [@jjmartres](https://github.com/jjmartres))
- **Comet and mosaic names:** comets show their official name, such as C/2025 R3 (PANSTARRS), and mosaics of unknown objects get a Mosaic badge. Folders and files keep their names.
- **Slideshow:** a new Zoom out and rotate style.
- **Sky map telescope frame:** a Telescope button keeps your telescope's frame centered while you move the sky, and **Frame this object** fits a mosaic to the object.
- **Colors:** Dark and Light use neutral grays, so your pictures stand out. If you already use Dark you keep the navy as **Dark (classic)**; choose **Dark** in **Settings -> General**.
- **Panel icons:** the small icons beside headings are gray now, so amber marks what you can act on.
- **More menu:** when the navigation bar has more tabs than fit, the last ones move under **More** at its end. Storage opens in **Settings**.
- **Best now in Control:** **Image** counts down three seconds, with an **Undo** button, before the telescope moves. High objects with hours left are listed first.
- **Printing one object:** the page opens on your newest processed picture, or the deepest stack, unless you chose a cover. Upright pictures print larger.
- **Seestar connection key:** the guide in Control now has a drawing for each step, and you can drop the app file on the page.
- **Blocked view in frame review:** frames shot into a roof, a tree or a wall are now flagged Blocked view.
- **Confirmations:** deleting backups, sub-frames, archive files, log entries and framing presets asks in Nebulis's own dialog instead of a browser prompt.
- **First import:** an empty library shows what is being copied and how far it got, instead of "Your library is empty", and says when it is done.
- **Planning after dark:** the Planner, Forecast and object pages count from the current time: past hours are shaded, targets too low now come last, and the next clear hours are named.
- **Object names on a picture:** each name now sits on a line leading out of its ring, so it no longer covers small objects. Select the name for its details.
- **Library health:** also finds damaged files, folders no object uses and a damaged database. **View list** shows what each issue affects, and removing duplicates asks first.
- **Run a plan:** choose the exposure time for a Seestar plan before you start it. Each option's explanation now sits behind an (i).
- **Planner blocks:** move and resize them from their details window, on a touch screen or with the keyboard.
- **Alerts:** clearer titles, one summary for a night of automatic imports, and dew warnings only when you are imaging or have a plan.
- **Free up Seestar space automatically:** while imaging, Nebulis can delete the oldest sub-frame folders already in your library when storage runs low. Off by default, in **Control -> Setup -> Storage**.
- **Reporting bugs and ideas:** the links in the app now open an issue on GitHub instead of an email.

### Fixed
- **Control's Tonight card** now shows plan times in the observing site's time zone, matching the Plan tab, even for a site with no time zone set.
- **No frames warning:** a run that has just started no longer counts from the last frame of the run before it.
- **Planner:** pressing the plus button twice quickly no longer plans the same target twice.
- **Control history** lists an object once when a plan and a run you started yourself called it by different names.
- **Stop Imaging and Stop all in Control:** Nebulis now checks that the Seestar really stopped, tries another way if not, and says when it may still be imaging. Stop Imaging also stops a running plan.
- **Control history:** it keeps the frames of both runs when you stop a target and start it again within a minute.
- **My Catalog:** an object no longer shows as not imaged when its mosaic entry has no pictures.
- **Usernames:** spaces around a new username are dropped, so it cannot look like an existing account.
- **Run a plan:** the window now stays open to say the plan was sent, and no longer comes back when the plan ends.
- **Control run figures:** a new run no longer shows the time from earlier runs while it waits for its first frame count.
- **Control after a failed go to:** it now says the aim is not confirmed, instead of showing the telescope on target.
- **Sky map time bar:** pressing the Dark or Dawn line now picks a dark time, and both lines are named.
- **Night wording:** a finished or never-dark night no longer promises dark skies.
- **Classic object page:** it now asks before deleting a processed image, and says when the delete fails.
- **Server log:** server errors are now written to it, so a failed action can be traced afterward.
- **Touch screens:** buttons that only appeared when the mouse was over a card now show on tablets and other touch screens.
- **iPhone Home Screen:** the top bar no longer sits under the status bar when Nebulis is added to the Home Screen.
- **Deleting on a network drive:** deleting an object, a night or its sub-frames no longer freezes Nebulis while the files are removed.
- **Empty space under a short tab:** on object and night pages, the blank area left after switching tabs now closes as you scroll up. (thanks [@jjmartres](https://github.com/jjmartres))
- **Product tour:** reloading the page during the tour no longer leaves its sample object and location behind, and closing it no longer deletes your own M31 pictures.
- **Asteroids and comets on a picture:** one failed SkyBoT lookup no longer blocks every picture for ten minutes. Nebulis tries again by itself, and you can press **Try now**.
- **Telescope settings:** changing one setting, such as automatic import, no longer puts back an old address or USB path you had since corrected under **Manage connections**.
- **Offline telescopes:** a telescope that drops out during a sync shows as online again within a minute of coming back. It used to take five minutes.
- **Sync now in Settings:** when a sync fails, the Telescopes page now says why. It used to show nothing.
- **Two Seestars on a Mac server:** with one connected, Nebulis could read its files as if they came from the other. It now makes sure which telescope it is reading.
- **USB telescope not plugged in:** a sync now says so and names the path it looked for. It used to finish as if there was nothing new.
- **Folder imports:** folders such as LIGHTS and stacked inside one object's folder stay with that object, and a lone text file no longer becomes an object.
- **Dropping a folder to upload:** a folder the browser cannot read no longer leaves the import waiting forever, and the dialog counts the files it leaves out.
- **Photo in Log Observation:** a HEIC or WebP photo is now refused with a message. It used to be left out without a word.
- **Unlinking a folder:** an object with finished pictures or project files stays in the library, and unlinking during a rescan no longer leaves empty objects behind.
- **Moving the library:** a move no longer starts during an import or scan, and stops when a folder cannot be read instead of leaving it behind.
- **Library in use:** messages now name what is running, such as an archive run, and a folder import waits for it, then starts.
- **Suggested goals by telescope:** a Seestar goal now goes on LP or IRCUT, the names its frames carry, so your hours count. Custom rigs can set each filter's type under **Settings -> Hardware**.
- **Suggested goals:** long, thin objects such as tilted galaxies were rated fainter than they are, so they asked for too many hours.
- **Printed reports in Night:** the object, night and logbook reports were black text on a black page. They now print dark ink on white from every theme.
- **Shared plan:** the card could show the day before when the site was in another time zone, and the hours under its chart ran into each other.
- **Missing or damaged database:** Nebulis now stops and shows how to bring back your newest backup. It used to start as a new install, or not at all.
- **Importing on the server's own computer:** a folder Nebulis cannot find or open there can now be uploaded, where the import dialog had no way on.
- **Saving twice:** a double click, or Enter held down, no longer makes two observing sites or logbook entries.
- **Impossible dates:** a date such as February 30 is now refused in the logbook, folder imports, packing lists and telescope plans. Older entries with such a date can still be edited or deleted.
- **Star trails:** Export for stacking is no longer offered, because lining the stars up would remove the trails.
- **Restoring a deleted object:** it no longer comes back with finished pictures that never load.
- **Adding a target in the Planner:** the plus button no longer places a target on top of another one or below the horizon.
- **Picture viewer at 100%:** it now shows the pixels of the full file, and Details gives the file's real size.
- **Server freezing on a large library:** opening an object, a telescope, Nights, Gallery, Storage, the Planner or the missing files list no longer holds up the whole server. Neither does measuring sub-frames, plate solving or poor-night alerts.
- **Integration per night in the Mac app:** linked folders now count, frames whose night was set by hand or whose names have no date count on the right night, and deleted nights no longer count.
- **Nights, frames and hours:** some nights showed too few or too many, mostly DWARF nights and mosaics. The object page, Library, calendar and reports now show the same figures.
- **Morning re-stacks:** a stack the Seestar app makes the next morning now belongs to the night before, and no longer adds a night of its own.
- **Session report:** a stack no longer counts as one frame, and a night with only the finished stack in the library now shows its frames and time.
- **That night's chart in another time zone:** the altitude chart, Moon and capture times were wrong when you opened a night from another time zone. They now use the site's time zone.
- **Moon advice:** the forecast and the Planner no longer disagree about a bright Moon. Both say planets, star clusters and nebulas through a narrowband filter, and to avoid galaxies.
- **Missing catalog pictures:** a picture that cannot be loaded in the Planner or the Wishlist shows a plain tile and is tried again, instead of a broken image.
- **Object distances:** corrected the distance or the description of 28 objects whose figures disagreed or were wrong, such as the Eagle Nebula and the California Nebula.
- **Catalog facts:** corrected the magnitude, size, type, constellation or description of about 500 objects against published catalogs, such as the Heart, Soul and Maffei 1. Objects already in your library are updated too.
- **Best nights in Explore:** of two similar nights, the one with less moonlight now comes first.
- **DWARF location with JPG import off:** a linked DWARF folder now gets each night's location from the telescope's GPS even when JPG import is off. (thanks [@tomansi](https://github.com/tomansi))
- **Memory cards taken for a telescope:** a card or USB stick could be mistaken for a telescope and get a hidden `.nebulis.dat` file, which you can delete. Nebulis now checks for the telescope's folders first.
- **Auto-import over USB:** it now finds a telescope's drive under a new drive letter or path, and no longer reports a failed import when another telescope's drive is plugged in.
- **Wind and temperature units:** a night's Conditions card and its printed report now use the units chosen in Settings. (thanks [@tomansi](https://github.com/tomansi))
- **Sync through a flaky connection:** a file that fails is tried twice more, and an ASIAIR that can't be read is now reported as an error. (thanks [@jjmartres](https://github.com/jjmartres))
- **A frame listed twice after a reclassification:** moving or merging an object could show a frame twice and make its totals too high. (thanks [@naamah75](https://github.com/naamah75) and [@jjmartres](https://github.com/jjmartres))
- **Goals on a mosaic:** progress now shows what each panel has, instead of counting all panels together, so it goes down on some mosaics. (thanks [@jjmartres](https://github.com/jjmartres))
- **Signal-to-noise on a mosaic:** the Integration card now shows what each panel has, and the hours left cover all the panels.
- **DWARF mosaics:** goals, signal-to-noise and frame grades go by panel for these too.
- **Goal buttons on the object page:** **Cancel** and **Save** are no longer cut off in a narrow Integration card. (thanks [@jjmartres](https://github.com/jjmartres))
- **Deleting an XISF or PSD:** a processed file that has no preview can now be deleted from its tile on the object page. (thanks [@tomansi](https://github.com/tomansi))
- **Deleting a DWARF night:** deleting a night now removes the whole DWARF session folder, including the telescope's working files and `Thumbnail` folder, unless something in it belongs to another night or object. (thanks [@tomansi](https://github.com/tomansi))
- **Frame review after deleting:** deleting a night's flagged frames no longer causes others to be flagged. (thanks [@jjmartres](https://github.com/jjmartres))
- **Frames the telescope rejected:** a sub-frame a DWARF or Seestar marked as failed is now left out of exports for stacking and listed under Rejected, even when it scored well. Press Keep to use one anyway.
- **Setup kept the wrong import choices:** the file types you tick in the first setup are now used. If you set up with an earlier version, check **Settings -> Telescopes**.
- **Moonrise and moonset:** times are right to the minute and the same in Forecast, Planner and the clear-night alert. A Moon already up at sunset no longer shows the next day's moonrise.
- **Damaged files:** empty, broken or cut-short FITS files and pictures are skipped on import with a reason, and no longer count toward your totals. **Add image** refuses them too.
- **Deleted objects:** saving an observation from a page left open no longer brings a deleted object back.
- **Events in twilight:** a pairing that is closest in twilight now says so, instead of calling the sky dark.
- **Readability:** small text, status colors, map controls and buttons are easier to read in Light, Dark and Night, and a button that is off now looks clearly off.
- **Star Trails, Milky Way and meteor frames:** they are no longer graded, so they are not all marked Bad or offered for rejection.
- **Library and Observations totals:** both pages now show the same object and observation counts. A mosaic counts with its object, there and in printed reports.
- **Forecast advice:** a night that is clear only in part now names the hours worth using, instead of "Stay inside".
- **Wrong telescope on a USB drive:** a DWARF plugged into the drive letter a Seestar had used could be taken for the Seestar. Nebulis now checks what the drive is.
- **Mosaic badge on long objects:** objects such as the Orion Nebula were marked Mosaic although they fit in one frame.
- **Red blocks in the Planner:** nebulas no longer turn red on every moonlit night when your telescope has a narrowband filter, including the one built into a Seestar.
- **Best now:** objects still up when darkness ends were shown as setting or peaking then.
- **Crab Nebula on other objects:** removed the Crab picture that still showed for M24, M35, M46, M48, M67 and M75 on some installs.
- **Control:** an old Seestar frame is no longer marked Live, and the weather readings no longer print over each other.
- **False stack warnings:** Control could say the telescope's stack had stopped between two frames, or call an autofocus a problem and mark the run as ended.
- **Control after a go-to or a stop:** the last picture keeps the name of the target it shows, a new run no longer starts with the last one's star chart, and Stop shows at once on the whole page.
- **Control after you stop a run:** it now grades the whole run, not just its last frames, so a night shot into dawn is no longer called Poor.
- **Session history:** a night that kept few of its frames, or filled the telescope's storage, is no longer marked Looking good.
- **Pages that could not load:** a failed request now says so, with a Try again button, instead of showing an empty page. Such a page can no longer be printed.
- **Library search:** a catalog number with a space, such as NGC 224, now finds the object.
- **Keyboard and screen readers:** fields, lists and icon buttons have names that are read out. Questions in Control and the upload boxes now work from the keyboard.
- **API errors:** an unknown address under `/api`, or a request body that is not valid JSON, now gets the same error format as everything else, instead of a web page or plain text.
- **Settings text:** the theme and the navigation bar are saved with your account, not in the browser as the page said.
- **PixInsight connector on Windows:** updating the connector failed because the installer left its files out.
- **Library drive warning:** a slow network drive no longer brings up the "not available" banner. It shows only when the drive has stayed unreachable for about a minute.
- **Too many requests:** scrolling a large library no longer uses up the limit that also covers signing in and saving. People behind the same address each get their own.
- **Signing out:** signing out now ends that session on the server, so a copy of the sign-in stops working too. Other devices stay signed in.
- **Logged nights disappearing:** moving a night or deleting a file no longer removes other logged nights from the object.
- **Lost notes:** a second note for a night is added to the first, and a note or plan change that cannot be saved now says so.
- **Failed imports:** files that could not be copied are no longer counted as imported. Nebulis names them and lets you try again.
- **Edited pictures after midnight:** saving an edited copy no longer creates a second night.
- **Different answers for one night:** Forecast and Planner now show the same score, best window and cloud cover.
- **Tiny targets in Plan My Night:** it no longer picks small parts of other galaxies.
- **Location menu on a phone:** it no longer runs off the left edge of a narrow screen. (thanks [@jjmartres](https://github.com/jjmartres))
- **Telescopes and sites on a phone:** names stay readable, and each row's actions are in a menu.
- **Unsaved work:** the picture editor, Log Observation and Settings now ask before they close with changes you have not saved.
- **Compare:** only nights with a picture are offered, so a catalog photo no longer passes for one of yours.
- **Logging after midnight:** Log Observation starts on the night still under way.
- **Reflection nebulas:** NGC 1333, IC 348, NGC 2071 and IC 447 are no longer recommended for a narrowband filter.
- **Bright galaxies listed as faint:** the Sculptor Galaxy, M106, NGC 4565 and four others now have their real brightness, so suggested integration goals are no longer far too long.
- **Filter advice for galaxies:** it no longer suggests adding narrowband under light-polluted skies.
- **Targets already sinking at dusk:** Tonight says they are highest at the start of the night, not that they climb. Charts in Explore, the Planner and Control show that same peak.
- **Stacks counted twice:** a planet's or the Moon's small preview files no longer count as stacks.
- **Telescope links:** clicking a night's telescope now opens Observations filtered to that telescope.
- **Angular size:** an object's About section shows it again.
- **Moon in the Planner:** a nearly full Moon is no longer drawn dark.
- **Number boxes in Settings:** you can clear one and type a new number.
- **Plans marked Missed:** a planned night with only the finished stack in your library now shows what was shot, in the Planner and on the calendar.
- **Imaging window:** Forecast and Planner times now follow your site's settings, and a night without a window says why. See **Help -> Dark and the imaging window**.
- **Midnight sun:** where the Sun stays up, you get a dash instead of a score.
- **Moving a night:** it keeps its weather, observing site and picture when you move it to another object, and its frames no longer stay counted on the old one.
- **Canceling a sync:** automatic import no longer starts it again within a minute. It waits for the next scheduled time.
- **First observing site:** the first place you add is now used, instead of the empty "My Location".
- **Loose files in an imported folder:** each one goes to the object its name or FITS header gives, not to the first object in the folder.
- **Restoring from the archive:** nights and files keep their telescope, for archive runs made from this version on. The message also counts deleted objects that came back.
- **Move back to default location:** it no longer fails because the first move left a copy there. The old copy is renamed, not deleted.
- **Archive disk not connected:** a missing folder is now reported, instead of offering to adopt it as a new archive.
- **Importing a folder again:** the result says the files were already in your library, not that they were imported.
- **Control stack count:** it now updates every few seconds and matches the telescope after Stop.
- **Control after a telescope plan:** it no longer shows Imaging now once the plan has ended.
- **Seestar on USB:** **Control** can now tell what is being imaged, instead of reporting the telescope's files as unavailable.
- **Another app taking over:** Control now says when a new stack was started elsewhere, instead of counting it as yours.

## 2.3.4 (345) - December 12th, 2026
### Fixed
- **Stretched frames in the viewer:** a FITS frame opened in the web viewer showed elongated stars and was cut off at the top and bottom, or at the sides for a portrait frame. It now shows the whole frame in its true shape. (thanks [@naamah75](https://github.com/naamah75))
- **Blank frame previews:** a preview picture that failed to save is now drawn again.

## 2.3.3 (343) - December 5th, 2026
### New
- **ASIAIR night alerts:** a message when guiding is lost, an autofocus fails or focus drifts, and again when it is over. (thanks [@jjmartres](https://github.com/jjmartres))
- **Follow an ASIAIR night live:** admins can watch its plan, guiding and equipment under **Control**. Read-only. (thanks [@jjmartres](https://github.com/jjmartres))
- **ASIAIR night log:** a night's **Telescope log** tab shows frames per target, autofocus runs, meridian flips and guiding. Recent failures go into the **Logbook**. (thanks [@jjmartres](https://github.com/jjmartres))
- **Rig trends and a maintenance log:** a telescope's **Trends** page charts star size, guiding, bad frames and focus over time, says what to act on, and marks your maintenance on the charts. (thanks [@jjmartres](https://github.com/jjmartres))
- **ASIAIR mosaics:** panels go to one `<target>_mosaic` object and each is graded against itself. Earlier imports move over on the next sync. (thanks [@jjmartres](https://github.com/jjmartres))
- **Best tonight for your telescope:** pick a telescope in **Explore -> Discover** to see targets that fit it and tonight's Moon, unfinished goals first. (thanks [@jjmartres](https://github.com/jjmartres))
- **Italian:** the whole app, its Help and the alerts are now in Italian. Pick **Italiano** in **Settings -> General -> Display language**. (thanks [@jjmartres](https://github.com/jjmartres))
- **Downloaded data:** **Settings -> Storage -> Cleanup** lists what Nebulis downloaded or built (sky map tiles, framing pictures, resized catalog pictures) and its size, with **Clear** for each.
- **PixInsight connector:** (thanks [@jjmartres](https://github.com/jjmartres))
  - **Scripts and agents:** other scripts and MCP servers can now drive the connector. See docs/PIXINSIGHT.md.
  - **Help:** a **? Help** button opens a guide to each part of the connector.
  - **Size before downloading:** a line shows how many files and how much the ticked nights bring, and the room left on the disk. **Download** asks before starting when the disk is short.
  - **Fetch new nights:** finds the nights taken since each downloaded object's last one and downloads them with their calibration.
  - **WBPP folders:** **Copy path** and **Show folder** give the object's lights folder.
  - **Publish:** it checks that the object picked is in the picture's solution, and can send the processing history as notes.
  - **Frame quality:** scripts can read Frame Analysis, keep or reject frames, and get an object's details, telescopes, site and signal-to-noise.

### Updated
- **Help in the top bar:** a **?** next to Settings opens the guide for the page you are on.
- **Searched targets on Control:** a picked object shows its height and direction, and its name opens details with **Framing & Mosaic**.
- **Backup Status:** reworked.
  - **Header:** the same plain header as Library and Gallery, with **Sync now** or **Cancel**. Its figures name the time span once ("678 files in 19 days"), and failed syncs show in red.
  - **Telescopes:** one row each, with the last sync and auto sync side by side and a small **Sync** button. Only an offline telescope gets a status word.
  - **Progress:** sits on the row of the telescope being synced, and says **Finishing up** while the new files are added to the library.
  - **Left out:** files the sync did not bring are a table of reason, count and size, with the file names one click away.
  - **Sync History:** grouped by day with what each day brought in. Checks that found nothing fold into one line, failed syncs stand out, and **Show older** replaces the page numbers. A sub-frame sync now names its telescope.
  - **Sync Details:** names the telescope, and lists new nights apart from nights that got more files.
- **PixInsight guide:** says what to do when PixInsight will not take the repository address (plain http): download the two scripts and add their folder under **Script -> Feature Scripts**.
- **Wishlist:** tidier toolbar, a new **List** view and **Open in sky map** on each card.
- **Clear a goal:** an X on each goal in the Integration card removes it when you save, and **Clear all goals** removes every one. The Mac and iPhone editors have it too.
- **Sky map from a link:** **Open in sky map** selects the object without drawing the telescope's field. The **Field of view** pill turns it on.
- **Filter aliases, one step only:** **Settings → Library** warns when an alias points to another alias, since aliases apply only once. (thanks [@jjmartres](https://github.com/jjmartres))
- **Selecting sub-frames:** Shift+click ticks a range of frames, and **Select → Not rejected** takes all that are not marked Reject. (thanks [@jjmartres](https://github.com/jjmartres))
- **FILTER and IMAGETYP in the copies for stacking:** exported and downloaded copies use your filter names and add a missing IMAGETYP, so WBPP groups them correctly. Library files are unchanged. (thanks [@jjmartres](https://github.com/jjmartres), and [@tomansi](https://github.com/tomansi) for the report)

### Fixed
- **Before you start warned about the wrong object:** starting from **Best now** after picking a target on the **Target** tab showed that target's height. The warning is now about the object you are starting.
- **Reconnect an unreachable Seestar:** **Control** now has a **Try again** button, in place of a grayed-out **Connect**.
- **Seestar with too many connections:** when the telescope refuses a new connection, **Control** now says so and what to close, instead of only that the connection closed.
- **An object's picture spinning forever:** deleting the picture an object used now returns it to its automatic picture.
- **Night dates on a phone:** dates on the **Nights** tab are no longer cut off.
- **Calibration on mosaic and filter nights:** a night filed under a mosaic or filter variant of an object now shows **Darks**, **Flats** and **Bias** instead of a dash.
- **Control, connection key screen:** it no longer shows **Connect** and **Stop all**, which cannot work without the key.
- **DWARF flats:** `CALI_FRAME` flats are now named after their filter and match their lights. (thanks [@jjmartres](https://github.com/jjmartres), and [@tomansi](https://github.com/tomansi) for the report)
- **Grading your own mosaics:** frames are compared with their own panel only, so a panel with few stars is no longer marked down.
- **Satellites on the sky map:** satellites now show, with orbits read from Nebulis and CelesTrak. (thanks [@jjmartres](https://github.com/jjmartres), and [@FabienDehopre](https://github.com/FabienDehopre) for the report)
- **Library share going offline:** the log now says why a network share was unreachable, once per change, and many requests share one check.
- **Sub-frames gone from a linked folder:** downloads skip missing files and the connector says to rescan. (thanks [@jjmartres](https://github.com/jjmartres), and [@tomansi](https://github.com/tomansi) for the report)
- **Dark of unknown settings picked first:** a dark known to fit now comes first. (thanks [@jjmartres](https://github.com/jjmartres), and [@tomansi](https://github.com/tomansi) for the report)
- **PixInsight connector:** (thanks [@jjmartres](https://github.com/jjmartres), and [@tomansi](https://github.com/tomansi) for the reports)
  - **After changing server:** the old object, nights and calibration are cleared, and thumbnails are cached per server.
  - **Publish:** *Nights it was made from* starts from the nights downloaded or ticked. A night with no sub-frames says so, and a night with no telescope shows `-` instead of `Rig`.
  - **Calibration:** flats of several filters show one row each, and the Calibration Library **Download** button works again.
  - **Library list:** object names are no longer cut off, and a missing API key points to **Settings -> API keys**.
- **Calibration sets and other software's files:** text files and other software's masters are no longer counted as frames. (thanks [@jjmartres](https://github.com/jjmartres), and [@tomansi](https://github.com/tomansi) for the report)
- **DWARF 3 across a firmware update:** `DWARFIII` and `DWARF 3` are now one telescope and camera, as are DWARF II and DWARF 2. (thanks [@jjmartres](https://github.com/jjmartres), and [@tomansi](https://github.com/tomansi) for the report)

## 2.3.2 (336) - December 5th, 2026
### New
- **Sky map:** a new page shows tonight's sky over your site, drawn by Stellarium, with your imaged objects, your wishlist, the catalog and your horizon. Scrub through the night and pick an object to see your telescope's field on it, with rotation and mosaic. A **Universe** view places your objects at their real distance. Open it from **Explore -> Sky map**, or add it to the nav bar in **Settings -> General -> Navigation bar**. (thanks [@jjmartres](https://github.com/jjmartres))
- **A logbook for each night:** a **Logbook** tab on the night page keeps timed notes on what you saw and what went wrong. Nights with entries get a mark on the object's **Nights** tab, and a **Logbook** page lists them all (in **Settings -> General -> Navigation bar**). (thanks [@jjmartres](https://github.com/jjmartres))
- **Printable reports:** a night, an object or the logbook prints as a clean A4 sheet or saves as a PDF, from **Print / PDF** in the **…** menu. A night's report has the integration per filter, frames kept, calibration, conditions, rig, notes and logbook. (thanks [@jjmartres](https://github.com/jjmartres))
- **Four more catalogs:** boards for van den Bergh's 158 reflection nebulas, Barnard's 349 dark nebulas, Arp's 338 peculiar galaxies, and Lynds' dark and bright nebulas. An entry that is already a Messier, NGC, IC or Sharpless object counts with it, and every number works in search ("vdB 139", "B72", "Arp 85"). (thanks [@jjmartres](https://github.com/jjmartres))
- **Your rig's hardware:** an ASIAIR or custom rig's new **Setup** tab in **Settings -> Telescopes** holds its telescope, camera, filters, mount, focuser, rotator and optical configurations. **Link automatically** fills it in from your frames, night pages show it, and the planner reads color or mono and the filters from it. (thanks [@jjmartres](https://github.com/jjmartres))
- **Calibration:** Nebulis now shows what each night has and what you still need to shoot. (thanks [@jjmartres](https://github.com/jjmartres))
  - **On the Nights tab:** a **Calibration** column shows **Darks**, **Flats** and **Bias** for each night: found, worth a look or missing, matched like **Export for stacking**.
  - **What's missing:** the **Calibrations** page opens with the sets your nights of the last 7, 30 or 90 days have none for, and says what keeps a near match out (gain 120 instead of 100, a reducer's focal length).
  - **Calibration missing alert:** at the evening check, lists the sets tonight's planned targets will need and the library lacks. Off by default, in **Settings -> Alerts**.
  - **Flats by camera angle:** with a rotator, flats are kept per camera angle. Flats from either side of a meridian flip calibrate the whole night. Flats only match lights shot at the same focal length.
- **Signal-to-noise and hours left per filter:** the object page's **Integration** card gives each filter's signal-to-noise from the frames Frame Analysis measured, and the hours still needed to reach the goal in **Settings -> Library -> Signal-to-noise goal**. (thanks [@jjmartres](https://github.com/jjmartres))
- **Planner preferences:** **Settings -> Planner** sets what Plan My Night and **Plan tonight** favor: integration goals by time or signal-to-noise, the Moon, meridian flips, new objects or more data, well-known objects, and how strict framing is. Ranking starts as before, Plan My Night now reopens with your last choices, and **Restore defaults** resets both.
- **Your settings follow you:** theme, language, navigation bar, sort orders, planner choices, framing rigs and Control defaults are saved with your account, so they appear in any browser you sign in to. Layouts and tile sizes stay with each browser. (thanks [@jjmartres](https://github.com/jjmartres))
- **Large uploads:** project archives and processed images upload in parts, so a 3 to 4 GB PixInsight project no longer fails, and an interrupted upload resumes where it stopped. (thanks [@jjmartres](https://github.com/jjmartres))

### Updated
- **PixInsight connector:** pick the nights and filters to download, with their matching darks, flats and bias, in one folder per night, filter and rig, with a progress bar and resume. **Publish to Nebulis** sends the open picture to the object, and **Find** looks for your server on the network. (thanks [@jjmartres](https://github.com/jjmartres))
- **Control:** type or paste RA and Dec into the Go to search in hours or degrees. Before imaging, Nebulis turns on the Seestar's frame saving if it is off (**Setup -> Storage**). **Autofocus after going to a target** moved to **Setup -> Alignment and focus**.
- **Telescope editor tabs:** editing an ASIAIR or custom rig has four tabs, **Telescope**, **Connect**, **Import** and **Setup**. **What it shoots with** is gone: its camera and filters come from the hardware. (thanks [@jjmartres](https://github.com/jjmartres))
- **Processing status follows your images:** uploading a processed image or a project marks the object **Processed**, and removing the last one sets it back. A status you set by hand holds until those change. (thanks [@jjmartres](https://github.com/jjmartres))
- **Delete any calibration set:** the bin on a Calibrations row now deletes flats and flat darks too, and removes them from the objects they were attached to. Frames in a linked folder are never deleted. (thanks [@jjmartres](https://github.com/jjmartres))
- **Catalogs:** a **Grid** / **List** switch shows the catalogs as posters or compact rows. The **Show catalogs** filter is gone; every catalog is always shown.
- **Planner:** each target in the library list has a bar showing when it is up tonight, with a tick at its highest point.
- **Alerts:** a channel's alerts sit in four folding groups, Before the night, While imaging, After the night and Nebulis, one line each with its explanation behind the (i).
- **Settings:** tidier panes. The header no longer repeats each pane's description, longer explanations sit behind the (i), and the Devices and API keys lists match the rest.
- **Security updates:** the third-party packages Nebulis is built on are updated to versions with the latest security fixes.
- **First-run setup:** a clearer flow with a welcome, a skippable location step, and a review where you can edit each choice. New installs check the telescope every hour.

### Fixed
- **First-time setup failed at the last step:** on a new install, **Finish Setup** said "Authentication required" because creating the first account did not sign you in. It does now. If you are stuck on this, reload the page and sign in with the account you made.
- **Server froze while the apps loaded your library:** imaging time per night was read from every sub-frame on each request, which on a network share could stall the server for 15 seconds or more. It is now worked out once after an import.
- **PixInsight nights list:** showed "No filter" and no exposure. It now shows each night's filters and exposures. (thanks [@jjmartres](https://github.com/jjmartres), and [@tomansi](https://github.com/tomansi) for the report)
- **DWARF 3 Duo-Band and HO were two filters:** newer firmware renamed Duo-Band to **HO**. DWARF frames now read as **HO** either way, goals move over, and DWARF sub-frames get their exposure from the file name. (thanks [@jjmartres](https://github.com/jjmartres))
- **Control when a Seestar does not answer:** the readiness board said "Press Connect above" while Connect was unavailable, and now says the telescope does not answer. Labels no longer cut off on a tablet, and a mosaic's history counts panels, not visits. (thanks [@jjmartres](https://github.com/jjmartres))
- **Colors in the wrong theme:** some list lines, dialog borders and warnings followed your computer's light or dark setting instead of the Nebulis theme.
- **Unknown objects named by their folder:** an object the catalog does not know showed its stored id ("VDB31") instead of the folder name you gave it.
- **Docker healthcheck on another port:** a container on a port other than 8080 was reported unhealthy. The healthcheck now follows `PORT`, so a compose file needs no healthcheck of its own. (thanks [@jjmartres](https://github.com/jjmartres))
- **Smaller fixes:** Berkeley 59 is its own open cluster, not part of NGC 7822. Filter advice for a color camera says to shoot without a filter, not LRGB. The ISS orbit data age uses one unit everywhere.

## 2.3.1 (331) - November 30th, 2026
### New
- **Comets and asteroids in the Planner:** a **Comets** tab shows your comets and asteroids, with each one's best nights, and a comet's object page shows where it is tonight. Off by default, in **Settings -> Planner -> Suggest comets and asteroids**. NASA JPL's Horizons service is told your site only to within a few kilometers. (thanks [@jjmartres](https://github.com/jjmartres))
- **ISS passes:** the Sky Forecast page lists visible passes of the International Space Station over your site, with times, direction and brightness. A new **ISS pass** alert, off by default in **Settings -> Alerts**, tells you shortly before one. (thanks [@jjmartres](https://github.com/jjmartres))
- **ISS transits of the Moon and the Sun:** the Sky Forecast page also lists crossings near your site in the next week: exact time, how far to travel, a map and a solar filter warning. Distances follow your wind speed unit. The **ISS transit** alert, off by default, warns a day and two hours ahead. (thanks [@jjmartres](https://github.com/jjmartres))
- **Notable objects, asteroids and comets on your pictures:** under **Object names**, solved pictures now also point out rarities such as quasars and black holes when one is in the frame, each with a short story (22 so far). You can also search for TON 618 and plan it. **Settings -> Library -> Analysis** also shows what was in the frame, by sending the patch of sky and time, not your location, to IMCCE SkyBoT. (thanks [@jjmartres](https://github.com/jjmartres))
- **Night going wrong alert:** tells you when most of the latest frames are soft, clouded, trailed or dewed, and when they recover. Off by default, in **Settings -> Alerts**. It needs automatic sub-frame import during the night, ideally every 5 to 15 minutes. (thanks [@jjmartres](https://github.com/jjmartres))
- **Goal and poor-night alerts:** **Integration goal reached**, **Goal within reach tonight** (enough clear hours forecast, Moon not considered) and **Poor night** (far fewer or lower-scoring frames than usual). Off by default, in **Settings -> Alerts**. (thanks [@jjmartres](https://github.com/jjmartres))
- **Plan My Night knows your telescope:** on the web, it now favors targets that fit your telescope's frame, uses its filters, and leans toward narrowband targets under a bright Moon. Integration goals show about how many more nights they need. With a telescope set up, plans can differ from before. (thanks [@jjmartres](https://github.com/jjmartres))
- **Meridian flip in the Planner:** for ASIAIR and other equatorial rigs, a block that crosses the meridian shows when the flip happens, and warns when one side is under 30 minutes. To set up, edit the telescope in **Settings -> Telescopes** and open the **Import** tab. (thanks [@jjmartres](https://github.com/jjmartres))
- **Sky background in Frame Analysis:** with a matching dark or bias in your Calibration Library, each night shows how bright its sky was compared with your darkest comparable night. Hover or tap a frame's **Sky** value for its own figure. Frames are measured again once after upgrading. (thanks [@jjmartres](https://github.com/jjmartres))
- **Object value for off-center frames:** mosaic panels and off-center frames with no plate solution can now be measured, using a matching frame from within 4 hours, or ASTAP when you open the night. The header must record the pier side or rotator angle. (thanks [@jjmartres](https://github.com/jjmartres))
- **One stacking export set per telescope setup:** an object shot with different telescopes, cameras or reducers exports as separate folders, each with its own calibration and README. (thanks [@jjmartres](https://github.com/jjmartres))
- **Objects with a processing project show as Processing:** uploading a project to an unprocessed object now marks it **Processing**, including projects you already have. When you then upload a processed image, Nebulis asks once whether to mark it **Processed**. A status you set yourself is kept. (thanks [@jjmartres](https://github.com/jjmartres))
- **See inside a processing project:** open a stored project zip on an object page to see its final images, processing log, stage report and file list, and download single files without the whole archive. (thanks [@jjmartres](https://github.com/jjmartres))
- **Time zone for schedules:** **Settings -> General -> Time zone** sets the zone for the disk archive and nightly maintenance, from a searchable list, and the archive page shows the next run. Sites have their own **Time zone** field. A server that ran these in UTC now uses the site's local time. (thanks [@jjmartres](https://github.com/jjmartres))
- **Back to top:** after scrolling a long way down any page, an arrow button at the bottom right takes you back up. Clicking the current tab in the top bar does the same.

### Updated
- **Settings -> General is tidier:** **Appearance** and the navigation bar, saved in your browser, come first, with the language now under **Appearance**. Units and the schedule time zone share one section that applies to the whole server, and only an admin can change it. The **Compact page banners** switch is gone, since most pages no longer have a banner. The Backup Status banner starts folded, and remembers whether you opened it.
- **Navigation bar list:** **Settings** and **Help** are no longer in the list under **Settings -> General -> Navigation bar**. **Settings** has its own button, and **Help** is always in your profile menu, even if you had turned it off.
- **Calibrations header:** the large banner is gone. The page now has the same plain header as **Library** and **Gallery**, with the totals beside the title and your telescope on the right.
- **Disconnect from your telescope:** the Control page now has a labeled **Disconnect** button. Nebulis stops all control until you press **Connect**. The telescope is not stopped or parked.
- **Why a frame was flagged:** in the frame review viewer, hover or tap a flag such as **Clouds** to see the reason, in place of the single line of text in the header.
- **Frame review stretch slider:** it now stands upright beside the frame, and stays flat on phones. Double-click it to reset.
- **Sub-frames tab:** the table now uses the full width. The column with the night list and integration card is no longer shown on this tab.
- **Header and sign-in:** there is a new browser tab icon. The icon beside the Nebulis name in the header is gone, as is the "Sign in to your library" line on the sign-in screen.

### Fixed
- **Seestar firmware 10:** ZWO's Seestar firmware 10, released November 30th, 2026, changes how apps talk to the telescope. Control now uses the encrypted connection that firmware 10 requires. Firmware 9 connects as before.
- **Alert times on a Docker server:** for a site with no saved time zone, alerts could use the server's UTC clock, so the evening check ran at the wrong hour and messages showed the wrong times. They now use the zone at the site's coordinates.
- **Calibration matching on a Docker server:** the age of a calibration set is now counted in your site's time zone, not the server's, so the right flats are chosen.
- **Apple TV not finding a Docker server:** a server in Docker no longer hands out the container's internal address. When the host port differs from the container's, such as `8095:8080`, it learns the right port when an admin signs in to the web app on it. Set `PUBLISHED_PORT` to choose it yourself. The Apple TV side of the fix comes in the next Apple TV release, which searches your network directly when Docker hides the server from the usual search.
- **Review frames button at the top of an object page:** it now opens the frame viewer. Before, it often did nothing.
- **Settings header:** on a wide window, the figures no longer jump up beside the **Settings** title on some tabs, such as **Slideshow**. They now always sit below it.
- **Frame review thumbnail strip:** it no longer overflows at larger interface sizes, or changes width as you step through a night.
- **USB drive refused as a different one:** the sync error on the Library and Backup Status pages now has a **Use this drive** button when no other telescope owns the drive. Turning off **Track this telescope across Wi-Fi and USB** takes effect at once, and saving a telescope's settings clears its old sync error.
- **Deleted catalog objects looked untouched:** a deleted object's page now says it was deleted and has a **Restore** button at the top. (thanks [@jjmartres](https://github.com/jjmartres))
- **ASIAIR file names:** names with a decimal rotator angle or a **Custom Suffix** now import as sub-frames under their night. Frames already imported without a night are not moved. (thanks [@jjmartres](https://github.com/jjmartres))
- **ASIAIR frames imported too soon:** an import over the network during a session could copy a frame the ASIAIR was still writing, or fail with a size mismatch. Very new files now wait for the next import.
- **ASIAIR calibration matching:** exposure and temperature missing from a header are now read correctly from names such as `120_0s` or `-8_0C`. (thanks [@jjmartres](https://github.com/jjmartres))
- **Stacking export calibration:** flats now match by rotator angle, darks and bias by offset, and two ASIAIRs on one mount are told apart by focal length. With no flat within 2 degrees, the nearest is used and you are warned. (thanks [@jjmartres](https://github.com/jjmartres))
- **Frame Analysis mixed setups:** frames shot with and without a reducer could be compared with each other. Different optical configurations, telescopes and cameras are now graded separately. (thanks [@jjmartres](https://github.com/jjmartres))
- **Missing Object values:** frames that store the telescope's pointing as text, such as Telescope.live's, now get an **Object** value in Frame Analysis. When the header has no focal length, it comes from your telescope's optical setup. (thanks [@jjmartres](https://github.com/jjmartres))
- **Object names on processed images:** pictures from your own camera and telescope can now be annotated more often. Nebulis takes the position from the object they are filed under and the field width from your telescope's optical setup. (thanks [@jjmartres](https://github.com/jjmartres))
- **Telescope equipment edits kept:** **Save Changes** now also saves **What it shoots with**. (thanks [@jjmartres](https://github.com/jjmartres))

## 2.3.0 (325) - November 28th, 2026
### New
- **Control (BETA), Seestar only for now:** run your Seestar from the browser. Pick a target and press **Image**. The telescope goes to it, centers it and starts stacking.
  - **Live picture:** shows each step as it happens (opening the arm, slewing, plate solving, focusing) and the frame count while stacking. **Start preview** shows the camera live without saving anything.
  - **Tonight's plan:** the Plan tab lists tonight's blocks from the Planner. **Send to telescope** runs them and shows the current and next target. The LP filter turns on for narrowband targets and off for galaxies and clusters.
  - **Browse the sky:** a built-in sky map (Stellarium). Drag the frame over any part of the sky and press **Go to**, or click an object and press **Use**, even one that is not in your catalog. Press **Image** and the Seestar slews there and images it.
  - **Auto refocus and Auto dew heater:** turn either on when you start imaging. Auto refocus runs autofocus when the stars get larger and restarts the run, and the heater follows your site's forecast. Both keep running with the page closed, with limits in **Control -> Setup**.
  - **Before you start:** a warning if the battery will run out, the target is about to set, clouds or dew are likely, or the polar alignment is off.
  - **Storage and alerts:** the Storage gauge shows how many minutes of imaging fit on the telescope. **Storage nearly full**, **Low battery**, **Frames dropped** and **Clouds arriving** alerts are in **Settings -> Alerts**.
  - **Sync after imaging:** three switches in **Control -> Setup -> Storage** copy an object to your library when a plan target finishes or a manual run stops. They are off by default and work with the page closed.
  - **History:** every night the telescope imaged, with its sessions, totals and a log of readings.
  - **Connection key:** Control needs a key from the Seestar app file. The page links to ZWO's download, with APKPure, a third-party site, as a fallback.
  - **Phone apps:** Control on iPhone, iPad and Android is coming in a later version.
- **Single sign-on (OIDC):** sign in with Authentik, Authelia, Keycloak, Pocket ID, Google or another provider, alongside your password. An admin turns it on in **Settings -> Account -> Single sign-on**. To connect the phone apps, scan the QR code from a signed-in browser.
- **Password reset:** resetting an account's password, from the web or with `--reset-password`, now also removes its API keys and linked sign-ins. Create new keys for PixInsight and scripts afterwards.
- **Optimize plan:** a button in the Planner's schedule that puts the night's blocks back to back in the best hours, based on altitude, the Moon, your visible-sky map and the forecast. Blocks that have started do not move. **Undo** restores the old order.
- **Object page:** redesigned.
  - **Banner:** Nights, Integration, Frames and Processed in one row, with a progress bar under Integration when you set a goal. **Plan** is next to Download.
  - **All tab:** your processed picture large at the top, then the rest in a grid. **View -> Group by -> Night** shows one row per night.
  - **Nights and integration beside every tab:** a timeline of nights and your integration goals sit in a column on the right, on every tab but Projects. The Nights tab shows the integration card only.
  - **Nights tab:** frames and integration columns with a totals row. The View menu has a **Grid** layout of night cards.
  - **Thumbnails:** FITS and TIFF thumbnails keep the frame's shape instead of showing black bars.
- **Moon warning on the object page:** the **Tonight** panel shows how lit the Moon is, whether it will be too close to the target, how near it comes and between which hours. A strip above the altitude curve marks those hours.
- **Night page:** reworked to match the object page, with the same header.
  - **At the top:** conditions, how far the Moon was from your target, where you shot and your note.
  - **Review and export:** how many frames still need a decision, with **Review** and **Reject bad**, and **Export this night** for stacking.
  - **Telescope log:** on a night Control imaged, a tab with each session's readings and events.
  - **Totals:** the night's integration and frames match the object page, and the picture shown is the biggest stack.
- **Integration without sub-frames:** a night with no synced sub-frames, or only some of them, gets its frame count and integration from the stacked file's name. A Seestar target with eight stacks no longer shows "None yet".
  - **One total:** the banner, the integration card, goal progress and the Nights tab count the same nights, including a mosaic's. A night with no picture left is not counted.
  - **Re-stacks count once:** a `DSO_Stacked` picture from the Seestar app's deep sky stacking adds only the frames your other stacks do not already have.
- **One place to review sub-frames:** the night page and the object page share one review list, starting with the frames that need a decision. Keep, reject or delete a selection from one bar. Frames that have not been measured yet can be measured overnight with **Settings -> Storage -> Maintenance -> Analyze unmeasured frames overnight**, which is off by default.
- **Marks in the image editor:** add a crosshair or corner mark and choose its label, size and color. **Adjust** has an **Original** button to compare with the starting picture.
- **Picture viewer:** a **Details** toggle, a zoom menu, **Edit image** and **Favorite**. On the object page its menu can also mark a picture as processed or move it back to its night.
- **Slideshow in the Gallery:** the **Slideshow** button plays your pictures full screen with a slow pan and zoom.
- **Location from DWARF GPS:** a DWARF 3 night with no position in its FITS files now gets its location and altitude from the GPS in the stacked picture, and **Observed from** shows **From telescope GPS** (or your saved site when it is nearby). Older nights without a location are checked on the first start after updating. ([@tomansi](https://github.com/tomansi))
- **Image history:** saving an edit replaces the picture and keeps the previous version. **History** in the viewer's more menu lists earlier versions, with the original marked, and can restore, download or delete them. Restoring also keeps the current version.
  - **No more (edited) copies:** saving no longer adds a second picture named "M31 (edited)". If the editor can't overwrite a picture, it saves a copy instead.
  - **Limits:** up to 20 versions per picture, and the original is always kept. Pictures processed in another app and uploaded again work as before.
- **Missing files list:** **Settings -> Storage -> Location** can list the files the last library scan did not find, with when each went missing and a button to copy its path.
- **Copy file path:** the picture viewer's details panel can copy where a file is on the server.

### Updated
- **Faster gallery and syncs:** the Gallery loads its pictures as you scroll and large lists transfer compressed. Scheduled syncs skip objects with nothing new and check a telescope's calibration folders less often.
- **Top bar and page headers:** we were running out of room. The large banners took height that your pictures, charts and lists needed, so most pages no longer have one.
  - **One location:** choose your observing location once in the top bar. Planner, Forecast, Explore and the telescope's best-now use it, and those pages no longer have their own picker.
  - **Top bar:** the links follow the logo, and sync, location, **Settings** and your profile are at the right. **Help** and **Mobile & TV apps** are in the profile menu.
  - **Page headers:** Library, Observations, Gallery, Explore, Forecast, Planner, Help and Settings have a compact title row instead of a large banner picture. The Gallery's sort control is now in its View menu.
  - **Catalogs:** a simpler hub, a clearer board and wall, a filter menu in the header, and a new poster export dialog.
  - **Suggested goal:** the Integration goal suggestion shows the hours and the filter first. The details are under **Why these hours**.
- **The Library's Mosaic opens faster:** tiles appear in their final place, and a wall you have opened before loads from the cache.
- **Satellite and plane trails in the frame review:** a frame with a trail is flagged **Satellite / plane** in the review list. The **Scan Trails** window is removed.
- **Satellite identification is removed**, as noted in 2.2.0. The satellite catalog still downloads from CelesTrak, and stays under **Settings -> Sky -> Catalog data** for future use.
- **Large objects open faster:** the night list, the calendar and the review queue load only what they need.
- **Explore cards remember the plan:** an object added to tonight's plan from an Explore card now shows that it is planned.
- **Archive history by telescope:** the history on **Settings -> Archive** can be filtered by telescope.

### Fixed
- **Sun, Moon and planet frames marked bad:** their sub-frames are no longer scored or flagged. The checks look for stars, so good frames could be marked bad and left out of a stacking export. Their pages also drop integration time and goals, filter recommendations and **Tonight**, and show the **Sub-frames** and **Processed** tabs only when there is something in them. On a night with none, **Sync from telescope** and **Add processed image** are in the **…** menu.
- **Favorites replaced the Library's type filter:** the Favorites button now works together with the type filter, so you can see your favorite galaxies. **Filters** has a dropdown arrow like **View** and **Add**.
- **Gallery toolbar:** **Filters** has a dropdown arrow too, **View** stays on screen on narrow phones, and the Gallery no longer says you have no favorites or processed images when another filter is only hiding them.
- **Night page tabs stay put:** picking a tab no longer scrolls the tabs to the top of the page, as on the object page.
- **Hour labels on night charts drifted off the hour:** fixed for the nights Lord Howe Island moves its clock by half an hour. (thanks [@jjmartres](https://github.com/jjmartres))
- **Pictures filed under the wrong object:** names that differ only in capitals are one object, and deleting one of an existing pair no longer removes the other's files. Planet videos are sorted by planet, a comet is one object however it is spelled, and short or mosaic names such as `Horsehead` or `Andromeda Galaxy_mosaic` are recognized.
- **Pictures filed under the wrong night:** a run that went past 7 AM no longer splits into two nights or counts its hours twice. Photos dated only by their camera data follow the same after-midnight rule, deleted nights stay deleted when you change night grouping, and file names from NINA are dated.
- **Export for stacking froze a network library:** planning a night read every frame while nothing else could load, about a minute and a half for 300 frames. Now the app stays usable, several frames are read at once, and it opens in seconds the next time.
- **Storage page showed an empty library:** with a network library it read "0 B" for many minutes. Sizes now show at once, from the files Nebulis has on record.
- **Wrong address gave a blank page:** you see a "page not found" message instead.
- **Pages stalled with a network library:** the browser could hang while Nebulis checked pictures in the background. The app stays usable while it checks, and the nightly tasks no longer run again after every restart.
- **Linked folder nights after midnight:** a frame taken after midnight in a linked folder counted toward the next day's night. Those frames go on the night they were shot, and existing nights are corrected on the next start.
- **Downloads from linked folders failed:** downloading sub-frames for an object in a linked folder, such as from PixInsight, stopped with "Object not found in local library". Linked files in a ZIP go in a folder named after the object instead of `@src`.
- **Sync all sub-frames used the wrong telescope:** on an object imaged with two telescopes, each night now syncs from the telescope that shot it.
- **Export for stacking mixed calibration frames:** darks, bias and flat darks now match only lights from the same camera, and flats only from the same telescope. A new **Lights already calibrated** box exports lights that need no calibration. (thanks [@jjmartres](https://github.com/jjmartres))
- **Deleted nights came back:** when one of a night's files could not be removed, the night reappeared on the calendar with its old picture.
- **Failed deletes said they worked:** deleting a processed image, project archive or sub-frame whose file could not be removed dropped the record anyway. The record now stays and you see the error.
- **Reassign all telescopes did nothing to nights:** it reported the sessions as moved, but they stayed on the old telescope. They now move.
- **Cancel did not stop a sync:** a sync of several telescopes or of all sub-frames could carry on, and a canceled sub-frame sync lost track of files it had already downloaded.
- **Alerts for a telescope that was off:** scheduled syncs reported a failed import every time. They now wait until the telescope can be reached.
- **Large files from a Mac or Windows server:** files over 2 GB on a network share could not be imported.
- **Milky Way showed a manga:** an object named `MilkyWay` took its description and picture from an unrelated Wikipedia article. It now has its own.
- **Settings search finds more rows:** clear-night timing, language, the PixInsight repository URL, single sign-on, log download and units.
- **Failed loads say so:** a sync history that fails to load now shows an error instead of "nothing synced". The Planner does the same for tonight's targets, and **Add all wishlist targets** says when only some were added.
- **Missing Sharpless cutouts and nested-object figures:** a Sharpless object's sky cutout, and a Dwarf nested object's thumbnail, frames and integration, were sometimes empty.
- **API key names were visible to devices:** a paired device or an API key could read the list of API key names. Only a signed-in browser can now.
- **Telescope reboot and shutdown failed silently:** the buttons now report a failure instead of doing nothing.
- **Large sizes shown in megabytes:** exports and skip lists showed thousands of megabytes. They now show gigabytes, in the same units as the rest of the app.
- **Gallery group headings not translated:** Other and Unknown now follow your language.
- **Updates, Windows:** an update keeps `DATA_DIR`, `LIBRARY_DIR` and other settings added to the service. The tray follows a moved data folder, and **Install now** is no longer offered while a newer installer is still downloading. A failed beta update is reported.
- **Updates, Mac:** nothing downloads or installs until you ask. After an update the server restarts on the new version, a service you stopped stays stopped, and **Uninstall Service** stays uninstalled.
- **Updates in the browser:** **What's new** opens the new version's notes, the notes page opens instead of downloading, and **Install now** says so when the tray or menu bar app is not running.

## 2.2.3 (320) - November 15th, 2026
### New
- **Exposure settings within a night:** a night on the Nights tab shot at more than one exposure time, such as 30s and 15s, can be opened into one row per setting, each with its own frames and integration time.
- **Days for the Sun:** on the Sun's object page the Nights tab, its column, its group headings and filters say Days. On its observation page the day panel, the "no conditions" message, the telescope setup note, and the combine-days wording say day too.
- **Measure sub-frames at night:** a linked folder with sub-frames can be set to have its raw frames scored (clouds, star trails, soft focus) during the nightly maintenance. Choose it on the last step of linking, or later in **Settings -> Storage -> Linked folders -> Edit**. 
- **Calibration frames in a linked folder:** darks, flats, bias and `CALI_FRAME` folders inside a linked folder now show in the Calibration Library, read where they are, and can be downloaded and used by Export for stacking. Nothing is copied, and Nebulis never deletes them, so you no longer need to mount the telescope's storage just to read calibration data. A folder you previosuly linked shows its frames after its next rescan.
- **Linked folders, Remove now:** a folder that reports missing files has a Remove now link. It scans again and drops the index entries for files still missing, without waiting 24 hours. Your files on disk are never touched.
- **Re-download Subframes:** a night's Subframes panel has an action that fetches all of that night's raw frames again and replaces the copies already in the library.
- **Processed FITS:** a stacked or integrated `.fit` file (no subframes) can be marked as processed, like a picture, with the button on its tile or by dragging it onto the Processed tab. The arrow on its card unmarks it. The Gallery still shows pictures only.
- **Gallery settings, and Processed or Favorites:** Settings -> Library has a new Gallery page with the Gallery's opening choices, moved from Display. Choose Processed, Favorites, or both. With both on, the Gallery shows an image that is either one, where before they were mutually exclusive. The Gallery page's Filters menu and star button follow the same rule.
- **Explore by catalog:** Explore has a catalog filter for Messier, NGC, IC, Caldwell and Sharpless. Choose a catalog tile under **Browse by catalog** on Explore.

### Updated
- **Object page tab order:** Changed tab order to All, Nights, Subframes, Processed, Projects.
- **Missing files in a linked folder:** the notice and Help now say a missing file stays in the index for 24 hours and is removed on a scan after that, instead of "until a second scan".

### Fixed
- **Processed images no longer show "Unknown date" in the Gallery:** a picture added from the object page, and a Dwarf restack, belongs to no single night, so the Gallery had no date for it. It now shows the day it was added, in your observing site's time zone. (thanks [@jjmartres](https://github.com/jjmartres))
- **The page behind a popup no longer scrolls:** with an object card, a share dialog, the planner's date picker or most other popups open, scrolling over the dark area around the popup moved the page underneath. The page now stays put until the popup closes, including when one popup is opened from another.
- **Dropping a folder no longer imports its neighbors**: when the browser and the server ran on the same computer, dropping a folder with no sub-folders also listed the folders next to it. Now only the folder you dropped is listed. A folder of nights imports as one object with those nights, not one object per night.
- **Favorites no longer vanish:** a favorited picture was lost when the picture was marked as processed, sent back to its night, or saved over in the image editor, because the star was tied to the old file name. It now follows the picture, and deleting a picture clears its star.
- **The Sun is a solar system object:** the Sun was filed under Star. It has its own type, **Sun**, which the Solar System filter includes, and an existing Sun is moved over unless you set its type by hand. The Type box in Edit now always offers Sun, Planet, Natural Satellite, Dwarf Planet, Asteroid and Comet.
- **Annotate solver with a Docker data folder**: when the data folder was on the host, such as an external drive, the plate solver downloaded but would not start, so Annotate never got exact positions. Nebulis now runs the solver from a copy inside the container, keeps the download and star database on your data folder, and says so if the solver still cannot start.
- **Linked folders now show on the Observations calendar:** a folder you linked had its objects and observations in the library but none of its nights on the calendar, until you added a processed image to the object. Every night of a linked folder now appears, with its file counts and a picture.
- **A sub-frame's picture follows the file:** a frame downloaded again over an older or partial copy kept showing the picture it replaced, on every device, until the folder was deleted by hand. A preview is now redrawn whenever the frame it was made from changes, the browser is told to fetch the new one, and every preview already on an install is redrawn once after the update.
- **Sync all sub-frames repairs a short copy:** a frame cut off by a dropped connection used to count as already synced because a file of that name was there. A copy whose length does not match the telescope's is downloaded again.
- **Framing pictures when CDS is unavailable**: when the CDS cutout service could not be reached, the framing and mosaic preview switched to a different survey, so it no longer matched the sensor frame and fit verdict. Nebulis now draws the same DSS2 survey itself from the ESA Sky, MAST and CASDA mirrors, north up and centered on the object.
- **CDS mirrors:** name lookups (Sesame) and angular sizes (SIMBAD) now fall back to the mirrors CDS publishes at CfA Harvard and IDIA when the CDS site is unavailable, instead of quietly returning nothing.
- **Deleting an object no longer leaves empty nights behind:** the nights of a deleted object stayed in the library with no files, and came back as empty sessions when the object was restored or imported again. Deleting one of those empty nights then blocked a later import of that date. A deleted object's nights are now removed with it, so a new import starts clean. (thanks [@jjmartres](https://github.com/jjmartres))

## 2.2.2 (312) - November 11th, 2026
### Fixed
- **Settings would not save:** saving any setting failed with "Too small: expected array to have exactly 288 items" on a new install, where no visible-sky map is set. Settings now save. A sky map, location or minimum altitude you change on an observing site also reaches Settings and the phone apps straight away; before, they kept showing the old values until Nebulis restarted.
- **Image editor showed "Failed to load image":** opening a picture in the editor on a server install (Docker, Windows, macOS) left the preview blank, because the server's security policy blocked the editor's preview image. The editor opens again.

## 2.2.1 (309) - November 8th, 2026
### New
- **Three more observing catalogs:** the Catalogs page now includes the RASC Finest NGC list, the Abell planetary nebulas and the Berkeley open clusters, each with its own progress board, "My Catalog" wall, reference images, descriptions, distances and constellation data. A filter in the Catalogs banner lets you hide the programs you do not follow, and the hub cards are more compact to make room for all seven.
- **Observable filter:** the catalog boards and the My Catalog wall have an Observable switch that hides objects that never rise above your minimum altitude from your site. It is off until you turn it on, it is remembered, and it needs a site location.
- **Plan My Night, narrowband option:** a new checkbox, "I shoot through a dual-band or narrowband filter", sits under the cloud setting. Check it when your telescope has a built-in dual-band filter, such as a SeeStar's, and the plan uses the narrowband Moon limit for emission nebulas, so more of them are offered on moonlit nights. It is remembered, and a narrowband filter in Gear still counts without it.
- **Two weeks ahead:** the Forecast page has a new card under the nights, with one bar for each of the next 15 nights. A bar shows the chance of a usable night, worked out from about 100 runs of three weather models (the share that give at least 3 dark hours with clouds at 30% or less). Nights past the first week are shown faded as a trend. Hover or tab to a bar for the cloud range, each model's own odds and the Moon. It follows each site's imaging window and needs the server to reach the internet. (thanks [@jjmartres](https://github.com/jjmartres))
- **Imaging window:** choose what counts as tonight for each site, under **Settings -> Sky -> Sites -> Edit**. Start from astronomical or nautical night, which often suits narrowband filters, and move either end by a number of minutes. The Forecast, night score, Planner, Explore, "Up tonight" and the clear-night alert all use it, so they agree. (thanks [@jjmartres](https://github.com/jjmartres))

### Updated
- **Large libraries open fast:** Observations, the Gallery, an object's pages, Nights and the reports used to read every folder of your library from disk each time you opened them, so a library of 40,000 files behind a Docker volume or a network share took about 15 seconds. Nebulis now keeps an index of what is in the library and answers from it, in well under a second however large it grows, and checks the disk in the background. Files you add or delete outside the app are picked up by a nightly check and a full scan every week, and a file that is gone drops out of counts and lists at once. **Settings -> Storage -> Location** shows what the index holds and has a *Rescan library* button; Observations shows a one-line notice while it is still being built after an update, or when the library folder cannot be reached. If a drive or share is unplugged, nothing is marked missing.
- **Planner refinements:** the page now fits your window, with the targets and the schedule scrolling inside themselves, and the banner starts collapsed (open it with the arrow). In the collapsed banner the Moon and the cloud sit beside tonight's rating, and on wide windows the next nights sit there too, with Tonight first. The open banner is shorter, the chart under the schedule is shorter and names each target inside it, and the Visible sky button has moved to each site under **Settings -> Sky -> Sites**.
- **Sky Forecast says which night it is:** the rating reads *Tonight · Wed, Nov 4 → Thu, Nov 5* (with *in progress* before the 7 AM rollover), Sunset and Sunrise name their weekday, and the night ribbon labels each day with a divider at midnight.
- **Dwarf mosaic FITS:** mosaic captures now import each panel's `.fits` stack (and its lights, when subframes are on) as one mosaic object and session, instead of only the parent preview. The session card shows the combined mosaic.

### Fixed
- **Large pictures no longer crash the image editor:** a 24 MP stack could use enough memory to make Safari close the tab with a white screen when you saved. The editor now shows a screen-sized copy and the server applies the rotate, flip, crop and color changes to the original, so any size saves, on an iPhone or iPad too. Saving over a picture also keeps its first original on the server.
- **Annotate keeps its rings after you edit a picture:** rotating, flipping or cropping an image used to throw away its plate solution, and a stitched mosaic could not be solved again, so the object names were gone. The solution now moves with the edit, and a color-only change keeps it too.

## 2.2.0 (306) - November 1st, 2026
### New
- **Combined object page:** a new object page with every picture of the object in one place, in tabs for Images, Subframes, Nights and Projects, with your processed images shown large at the top. It is now the default. Switch to the Classic page, a grid of observations, with the small toggle at the top right of any object page, or pick the default under **Settings -> Library -> Object pages**. Classic may be removed in a future version.
- **Explore:** a new page, in the top menu, for finding a new target to image.
  - Search any name or catalog number (Pelican, M42, Caldwell 14), or browse by kind: Galaxies, Emission nebulas, Planetary nebulas, Supernova remnants, Star clusters and Showpieces.
  - Each object says whether you can see it from your site tonight (or in which months) and whether it fits your telescope's frame, is a tight crop, is tiny or needs a mosaic.
  - Add it to your wishlist, plan it for tonight.
  - **Wishlist:** a second tab, beside Discover, for the targets you want to shoot but have not yet. Add one from the search box or any card, give it a priority and notes, and schedule it for a night. Export or import the list as JSON. The Planner's Open full Wishlist button opens this tab.
- **Annotate:** open an image in the viewer and tap the target button to draw rings and names over the objects in it, each with a details card.
  - Images (png, jpg) are plate solved in the background, after each sync and every ten minutes while the library is idle. Turn it off under **Settings -> Library**.
  - With the rings showing, Download and Share ask whether to keep the original or save a JPEG with the rings drawn in.
  - Coming to the iPhone, iPad and Android apps in their 2.1.0 release.
- **Settings:** easier to find your way around.
  - A search box at the top finds any setting by name and jumps to it. Press / to focus it.
  - The sidebar is grouped under Equipment, System and Advanced, and only the page you are on stays open.
  - Sites and Catalogs now live under Sky.
- **Live stack:** on a Seestar's control page, the picture the telescope is stacking appears by itself when you open the page, as its own app builds it, and refreshes every 20 seconds. Pause stops it for everyone until you press Resume; the last picture stays on screen.
  - It only fetches while someone has the page open, and only redraws when the picture changed. It works while the scope shoots with its own app, and shows nothing until that app has started stacking.
  - Brightness has three settings: Darker, Seestar (matches the Seestar app's look, the default) and Brighter. Changing it redraws the picture without asking the telescope again.
  - Pausing and resuming needs an admin. Seestar only for now.
- **Imaging session from the control page:** the new *Imaging session* panel images a target with the telescope's camera. Tick what to do first (center on the position in Go to, autofocus, set the gain), choose the exposure (2 to 30 seconds) and the number of frames (10 to 240, or until you stop it), then press *Start imaging*. It stacks each frame as it arrives, and the stack shows in the picture panel under *Nebulis capture*.
  - **Like the Seestar app:** under the picture are the frames stacked, the integration time, the exposure, how many frames were left out, the star count and the star size. The panel adds elapsed time, time left, gain and a list of the preparation steps with what each found. The Session health panel charts the star size and star count of these frames, and the banner says Capturing.
  - **One combined FITS:** the stack is always saved as one file named like the Seestar's own, such as `Stacked_30_M45_10.0s_IR_20261028-211930.fit`, with a JPG beside it. It is a three plane float image with the sky taken off. Tick *Also save every frame as a FITS file* to keep each frame too, 16 bit GRBG Bayer like the Seestar's, in a `<target>_sub` folder. Both are in `captures/<telescope>/<target>_<date>/` inside the data folder, and the panel shows the exact path. *Download JPG* and *Download FITS* save the stack so far to your computer.
  - **A finished picture:** the JPG is cropped to the area every frame covers, has the sky gradient taken out, the color noise smoothed (star colors stay), and the star colors balanced and lifted a little, with highlights rolled off so star cores do not clip. The FITS is not touched by any of this.
  - **Autofocus:** finds the sharpest focus from star size in about eight short exposures, by following how star size changes with focus position. Run it with *Autofocus* in the Focus panel, or tick it in the session. It puts the focus back if it finds no stars or you stop it.
  - **Auto gain:** *Auto gain* in the Camera panel sets the gain for the exposure you chose from the sky level in a test frame: higher under a dark sky, lower under a bright one, and lower again if bright stars clip.
  - Frames are lined up by their stars (a shift and a turn, so the Seestar's field rotation is handled) and averaged. A frame that cannot be matched, such as one taken through cloud, is counted and left out of the stack; the panel says why.
  - The camera belongs to one job at a time: centering, autofocus, auto gain and imaging take turns, and none starts while the telescope's own app is imaging. Stop ends the run after the frame being taken. It will not start with less than 1 GB free. Admins only. Seestar only for now.
- **Center on target:** on a Seestar's control page, under Go to, *Go to and center* slews to the target, takes a short exposure, plate solves it and corrects the aim until the target is within about 2 arcminutes of the middle (up to four rounds). *Measure offset* only takes one exposure and shows how far the frame is from the target, without moving anything.
  - A plain go-to from here is an open-loop slew and can land a few arcminutes off; the Seestar's own app corrects that after its go-to, and this does the same.
  - It needs the telescope connected, the plate solver installed (Annotate installs it), and the filter wheel on IR or LP. It refuses while the telescope is imaging with its own app. Admins only. Seestar only for now.
  - **See where it points:** each picture centering takes appears in the picture panel as soon as it is taken, under the *Centering* button, and stays after it finishes. A white cross marks the middle of the frame, where the telescope points. Once the picture is solved, an amber ring marks the target, or an arrow at the edge points toward it when the target is outside the frame.
- **Seestar control page banner:** a new Lagoon Nebula picture, softer Disconnect and Stop buttons, and a status pill that says what the telescope is doing: Capturing (with the target), Slewing, Tracking, Parked, Exposing, Not connected or Unreachable. While it captures, the banner also shows frames tonight, total exposure and exposure per frame, beside the sensor temperature, focus position and filter.
- **How the night is going:** on a Seestar's control page, a Session health panel charts the star size and star count of tonight's frames and says what the trend means: stars growing while their number holds (the focus may have drifted, consider refocusing), fewer stars (cloud or haze), or stretched stars (wind, tracking or the mount's level). Each dot is a frame graded against the rest of the night.
  - Frames are read from the telescope's share a few at a time, only while the page is open.
  - A *Sky now* strip under the banner shows cloud, dew risk (how far the air is above its dew point), wind, seeing, and the Moon with how far it is from where the telescope points.
  - If a capture stops writing frames for about five minutes (clouds, lost tracking, or the Seestar app closed) the page says so. Under **Settings -> Alerts**, the new *Imaging stopped* event sends a push, ntfy, Discord, Slack or webhook message once per stop, and never when the telescope is parked. It is off until you tick it.
- **What the telescope is imaging:** on a Seestar's control page, the top of the Mount panel names the target it is imaging right now, with the catalog picture and facts (type, constellation, magnitude, size) and how much it has shot tonight: frames, total exposure, exposure per frame, filter and the time of the last frame.
  - The target comes from the folder and frame names the telescope writes to its share, so it is what the telescope itself is shooting. When nothing is being written it shows the catalog object nearest where the mount points, marked *Pointing at*.
  - It also says how far the mount is from the object's catalog position, which is the aim error Center on target corrects.
- **Run your plan on a telescope:** in the Planner, the **Run** button in the schedule header runs the night's plan against a live Seestar. A short check comes first (is it connected, is a target too low or too near the Moon, does the forecast look cloudy, can it center), then **Start plan**.
  - At each block's start time it slews to the target, centers it by plate solving (optional), selects the block's filter, keeps it tracking until the block ends, then moves to the next. A block that is already over is skipped, and one that is already under way starts at once.
  - A bar above the timeline shows which block it is on, what it is doing and a countdown, with a dot per block, and **Pause**, **Skip** and **Stop** (admin). The telescope's control page banner shows *Plan 2 of 4* while it runs. *Park when the plan is done* is optional.
  - It points and tracks the telescope; it does not start the telescope's own capture, so start that in the Seestar app. A run lives on the server: restarting the server ends it, leaving the telescope tracking. Seestar only for now.
- **Frame quality:** a night's Sub-frames list (on its observation page) shows what is wrong with each raw frame. (thanks [@jjmartres](https://github.com/jjmartres))
  - Every frame gets a score from 0 to 100 and a Good, Fair or Bad grade against the rest of its night, with flags for clouds, faint objects, star trails, soft stars, satellite or plane streaks, sensor spots, no stars and noise.
  - Sort any column, see the whole night in a strip, hide good frames with Flagged only, and rest on a row for a larger preview with every reason in words.
  - Select bad frames and discard them (a frame in a linked folder asks first).
  - Opening a night measures it in the background. **Settings -> Library** can measure new nights automatically. **Analyze Frames**, on an object page, opens the same review with a night picker.
  - Mark frames Keep, Reject or back to following their grade (K and X in the picture viewer), and export a night's numbers as a CSV with an accepted column for PixInsight or Siril scripts.
- **Export for stacking:** the object menu builds a ZIP of the kept lights from the nights you pick. (thanks [@jjmartres](https://github.com/jjmartres))
  - It adds the matching darks, flats, flat darks and bias from your Calibration Library, laid out for PixInsight WBPP or Siril, and lists what is missing before you download.
  - Combine subs can leave out rejected and bad frames.
- **Integration per filter:** the object page has an Integration card with the time shot through each filter, a goal you can set per filter, and what is left. (thanks [@jjmartres](https://github.com/jjmartres))
  - Library, Wishlist and Planner cards show it as "4h left · Ha".
  - Merge filter names that differ between telescopes (Ha, H-alpha, H) under **Settings -> Library -> Filter aliases**.
  - **Suggest goals** in the Goals field proposes hours per filter from how bright the object is, your site's Bortle class, how much the Moon may cost and a quality level (Standard, Deep or Showpiece). The Wishlist popup has it too, so you can plan a target before importing anything.
  - Pick the telescope you will shoot with and it only names filters that telescope can use (a SeeStar or Dwarf counts as a color camera; list an ASIAIR or custom rig's camera and filters under **Settings -> Telescopes**). It is an estimate: Use these hours fills the goal fields, and nothing is saved until you press Save.
- **PixInsight connector:** a script that connects PixInsight to your Nebulis library. (thanks [@jjmartres](https://github.com/jjmartres))
  - Browse your objects and nights from inside PixInsight and download a night's sub-frames.
  - Find the matching darks, flats and bias in your Calibration Library.
  - Back up process icons and project files to an object's Project archives.
  - Turn it on under **Settings -> Features** (off by default), then add the repository URL shown there in PixInsight (**Resources -> Updates -> Manage Repositories**).
  - It signs in with a personal key from **Settings -> API keys**. A key acts as you, with your access (a viewer's key is read-only), shows when it was last used and can be revoked at any time. You can have up to 5.
- **Rigs and optical trains:** each night is tied to one of its telescope's optical configurations (Native, Reducer 0.75x). (thanks [@jjmartres](https://github.com/jjmartres))
  - The rig is the one chosen on the observation page, else read from the focal length in the pictures' headers, else the telescope's only configuration.
  - The object page can group nights by rig, the Observations list has a Rig column and filter, and folder import has an Optical train choice.
- **Alerts:** **Settings -> Alerts** sends a message to an ntfy topic, a Discord or Slack channel, or any webhook (Home Assistant, n8n). (thanks [@jjmartres](https://github.com/jjmartres))
  - Choose events per channel: a clear night is coming, an import finishes or fails, or an update is available. Channels can be paused or tested.
  - The clear-night check runs once each evening at a time you choose.
  - Messages come in English, French, German, Spanish and Dutch, and webhooks can be signed.
  - iPhone push needs the iPhone app's 2.1.0 release, coming soon. Turn on Alerts from this server, then pick what each phone gets under **Settings -> Alerts -> iPhones**.
  - Each iPhone can add a Tonight's plan line or a Dew risk warning to its alert (also needs app 2.1.0).
- **My Catalog:** a wall of your own pictures for each catalog, with an edit mode to choose which picture each tile shows and a poster you can save. Open it from a catalog's board on the **Catalogs** page.
- **Pictures of your gear and sites:**
  - Add your own photo of a telescope under **Settings -> Telescopes -> Edit**. A cut-out on a transparent background looks best.
  - Add photos of the garden, the skyline or the spot you set up from under each site in **Settings -> Sky -> Sites**. The iPhone and iPad app can take them too, from app 2.1.0.
- **SeeStar dark library:** the darklibrary folder at the root of the telescope's storage is copied on every sync and shows on the **Calibrations** page with your other darks.
  - If the telescope rebuilds it, the new files replace the copies and the old ones go to a hidden folder.
  - Add Telescope (**Settings -> Telescopes**) has a new Sync calibration frames switch, on by default, that also covers Dwarf CALI_FRAME and ASIAIR Dark, Flat and Bias.
  - **Restore from the archive brings objects back:** restoring from an archive disk no longer stops at objects your library has lost. Objects that are gone are added back, objects in the trash are revived, and their files, nights and layout are restored. Catalog details, thumbnails and weather follow, as after an import.
  - **Settings -> Archive -> Browse:** objects the library does not have say so, and *Restore N objects* brings back everything that is missing in one go.
- **Use an existing library:** in **Settings -> Storage -> Move**, tick *Use an existing library* to point Nebulis at a folder or network share that already holds your library, such as a backup, without copying anything.
  - Afterwards Nebulis registers the files it finds, moves objects whose folder is not there to the trash (restorable, with their notes and observations kept) and removes file records that point at nothing.
  - **Settings -> Storage -> Cleanup:** *Objects with no folder* now also finds objects that have observations but no files, even after *Missing files* was repaired first.

- **Control center:** a new page in the top menu, **Control**, which appears once a Seestar is set up (hide or move it under **Settings -> General -> Navigation bar**). It is an operations center, with everything the telescope reports on one page. Seestar only for now.
  - **Several telescopes:** a row across the top lists every Seestar, each with its color and whether it answers. Pick one to switch; the address changes too, so a telescope can be bookmarked and the back button steps between them. Nebulis opens the one you used last, and the same tab stays open when you switch. The old address (`/telescopes/<id>/control`) still works.
  - **Gauges:** a row at the top stays in view on every tab: battery (with a trend, and about how long it will last when it is not charging), temperature, Wi-Fi signal, free space, the mount, and a readiness verdict. Trends cover the time the page has been open.
  - **Readiness:** checks the telescope before you start and lists what needs a look, worst first, each with what to do about it: battery, free space, Wi-Fi signal, the arm, polar alignment, the filter wheel, the telescope's clock and position, and temperature. It folds to one line when everything is fine.
  - **Instruments:** where the telescope points (a compass, an altitude bar, coordinates and the tilt sensor), its optics (the field of view drawn to scale beside the Full Moon, and the focal length its last plate solve fits), both cameras and focusers, the filter wheel, the features of the model, power and temperature, the network link, storage, the clock and position against your observing site, and the telescope's own events as it works.
  - **Setup:** raise or fold the arm, the dew heater with its power, reboot and shut down (each asks for a second press). *Polar alignment* runs the Seestar's own three-point routine and draws the result as a target with the correction to make; the telescope keeps its last result, so the target is there when you open the page. The telescope's settings are listed read only, with the ones that matter to imaging first.
  - **Connection key:** newer Seestar firmware (7.18 and later) only takes these commands from an app that holds a key ZWO builds into its Seestar app. In Setup, get the app file from ZWO's Seestar app download page (the page links to it; use the Android download marked Google Drive), then press *Choose the Seestar app file* and pick it. Nebulis reads the key from it on the server, keeps only the key (sealed, never shown or sent to a browser) and deletes the file. Remove or replace it from the same panel.
  - **Session log:** while Nebulis captures or runs a plan on a Seestar, the server logs its battery, temperature, Wi-Fi signal, free space, pointing and frame counts every 15 seconds, even with no page open, and keeps each night's log for a year. Under *Instruments*, open a session as trends, export it as CSV or delete it. *Record now* logs by hand, for a night imaged with the Seestar app. Logging carries on for a minute after the job ends and stops if the telescope stops answering.
  - **The picture comes first:** on the Operate tab the picture and the mount controls are at the top, sized to fit the screen under the banner, with readiness and the sky conditions below. The gauge row is slimmer.
  - The Wi-Fi name and password, the serial number and any setting that looks like a credential never leave the server.

### Updated
- **Plan My Night:** smarter about weather, filters and the Moon. (thanks [@jjmartres](https://github.com/jjmartres))
  - It reads the hourly forecast, leaves cloudy slots empty and says which, and puts small targets in the steadiest air. Turn this off in the Plan My Night dialog.
  - It suggests the filter with the most time left that the Moon allows, and favors objects with time left toward their goals.
  - Objects you can only image in narrowband count as narrowband only when your Gear lists a dual-band, tri-band or narrowband filter.
  - Mark a block broadband or narrowband. A nebula 40 degrees from a full Moon is no longer flagged red when shot through a narrowband filter, and the night header says which kind of filter suits tonight.
- **Plan vs actual:** scheduled blocks show how much was captured ("1h 40m / 3h"), and the Observations calendar shows planned nights next to what you shot. (thanks [@jjmartres](https://github.com/jjmartres))
  - Plan a missed block again the next night or mark it skipped.
  - A block that ended less than a day ago with nothing imported yet shows "Awaiting import".
- **Best tonight** means the same thing in Planner, Explore and Wishlist: how well a target is placed tonight, blended with how rewarding it is to shoot.
  - The Planner's target list has an Order menu (Best tonight or Best conditions) and a compass button that opens Explore on the night you are planning.
  - Explore and Wishlist cards link back to the Planner.
- **Settings:** easier to find your way around.
  - A search box at the top finds any setting by name and jumps to it. Press / to focus it.
  - The sidebar is grouped under Equipment, System and Advanced, and only the page you are on stays open.
  - Sites and Catalogs now live under Sky.
- **Mosaic layout:** next to the grid, the Library and the Gallery can show a Mosaic that sizes each tile by how much you have done with it. Switch with the Layout control in their toolbars.
- **Collapsible banners:** the banner at the top of most pages folds to one slim row with the page's key figures, and Nebulis remembers your choice for each page. The Planner's night banner folds the same way.
  - Turn on **Settings -> General -> Compact page banners** to start every page folded.
- **Speed:** FITS thumbnails and previews build about ten to thirty times faster, so a 50 MB stacked frame takes about a tenth of a second.
  - Small stars are kept instead of dropped. Thumbnails are redrawn once after the update.
  - Catalog and sky pictures load faster and fail less often when the sky survey is slow. If the DSS2 sky survey (CDS) cannot be reached, pictures come from the SDSS or Legacy Survey services and are swapped back once it answers.
- **Object page:** easier to scan.
  - The banner shows the name, one line with status and telescopes, the object's other names, and a single row of figures (observations, sub-frames, magnitude and distance).
  - Tonight's visibility and the filter recommendations share a panel beside it. About is a collapsed row at the bottom, and Integration and Processing Projects share one card.
- **Object names and catalog numbers** come from one catalog, checked against Wikipedia and the OpenNGC database.
  - Popular names were added where missing (Ghost of Cassiopeia, Statue of Liberty Nebula, Crystal Ball Nebula, Southern Pleiades, Running Chicken Nebula, Spirograph Nebula and others), and abbreviations are spelled out ("tet Car Cluster" is now the Southern Pleiades).
  - A Sharpless number now opens the same object as its NGC or IC number (Sh2-190 is the Heart Nebula, Sh2-275 the Rosette), and so does an old duplicate NGC or IC number. Folders already in your library under one of these numbers are merged on the next server start.
  - Any NGC or IC number now resolves to its object, including faint ones that are not in the browse list. "Also known as" no longer repeats the object's own name or number.
- **Catalog pictures** are checked before they ship, and updating the catalog packs replaces the old pictures.
  - Left out: pictures with a "New Image" banner, labels, arrows or diagrams, thin strips of a galaxy's edge, black holes where a mosaic has no data, and copies shared between objects. Hand-picked replacements cover the Sun, the moons and planets and about thirty deep-sky objects.
  - Hubble pictures are twice as sharp, sky plates are framed to each object's size, and the southern Sharpless nebulas now show as clear red H-alpha clouds from the ESO VPHAS+ survey.
  - Every Caldwell, Messier and Sharpless description now describes the right object (the Beehive Cluster no longer shows the article about a beehive).
- **Library Health** (**Settings -> Storage -> Cleanup**): a new Duplicate session files check finds a capture stored twice under one object and deletes the second copy only after the bytes match the first.
- **Folder import** shows "Finishing" once every file is copied, instead of a full bar that looks hung.
- **Planner:** the night strip has a legend for its bars, dots and Moon disks.
- **Planner object popup:** a larger picture that opens full size when clicked.
- **Common names:** about 70 more objects, mostly Messier clusters and galaxies and popular NGC nebulas, now have the name people know them by (Shoe-Buckle Cluster, Phantom Galaxy, Spanish Dancer Galaxy), so search finds them by nickname.

### Fixed
- **Catalog search:** a Messier object is now listed once, as M45, instead of twice (M45 and a bare 45). This also fixes the Go to box on a Seestar's control page.
- **Forecast and Planner scores now agree:** the same night could read "Bad 16" in the Planner and "Fair 42" on the Sky Forecast page. The three upcoming-night cards on the Forecast page now use the Planner's score, so the Moon and the seeing count in both, and both use the same words (Bad, Poor, Fair, Good, Great, Ideal). Scores on the cards drop on moonlit nights.
- **Planner pictures of small galaxies** were a speck in a 1 degree field. New downloads are framed to the object.
- **Caldwell 102 and 103** pointed at the wrong objects. C102 is now the Southern Pleiades (IC 2602) and C103 the Tarantula Nebula.
- **Library objects:**
  - A target named with a description, such as "NGC 2244 Satellite Cluster" or "10P Tempel", now joins NGC 2244 or 10P instead of showing up as a second object, and its mosaics group under it. Existing objects are merged on the next server start.
  - Objects whose folder name has a space ("C 5") could show "No images yet" while the folder was full, after an old startup repair renamed it. Nebulis puts the folder name back on the next start and no longer renames folders.
  - Star clusters M24, M35, M44, M46, M48, M67 and M75 showed the Crab Nebula as their catalog picture, from a stale Hubble image the catalog pack never replaced. Nebulis now checks its Hubble images against the pack after an update and replaces any that differ.
- **Import:**
  - A restacked picture whose copy failed left an empty object behind that raised the "your library needs a one-time update" prompt. The object is now removed, and new ones start in the current layout.
  - The import dialog could sit at 100% for a minute or more on a slow network while thumbnails were fetched. It now waits at most ten seconds and builds the rest on first view.
- **Session report** listed only the first filter of a night shot in Ha then OIII. It lists every filter now.
- **Time zones:** dates now follow your clock and your site's, never the time in Greenwich (UTC).
  - The Observations calendar marked tomorrow as today every evening (from 7pm in the US Central zone, for example).
  - "Up tonight" on catalog and wishlist cards, and in the iPhone and Android apps, could ask about the wrong night between midnight and dawn when the server runs in Docker. Its best months could also be a month off on the last evening of a month.
  - The Planner's dark window and an object's Tonight panel are now worked out for the site's own night, even when your browser is set to another time zone.
  - Folder import put a FITS file's UTC capture time down as local time, so a frame taken after midnight could land on the next night. Files without a date in their name use the site's time zone now.
  - Downloaded sub-frame ZIPs, the session report and the Moon phase on new notes read the date in the site's time zone instead of the server's.

* Note - Satellite identification will be removed in v2.3. It was more of a novelty when Nebulis was first released and serves no real-world purpose

## 2.1.2 (295) - October 5th, 2026
### New
- Catalog: an object that sat inside the frame of something you imaged now counts as imaged too (example: Imaging M42 also counts M43, and imaging M51 also counts NGC 5195). These tiles show "In M42", the object popup says which object it was imaged with and opens it. How many objects count depends on your telescope's field of view, so a wider scope picks up more. Turn it off under Settings -> Library -> Credit objects in the same frame (on by default).
- Add Telescope: a new Find device button looks for SeeStar, ASIAIR and Dwarf devices on your network. Pick one and Nebulis fills in its address and telescope type.
- Library: change how big the object cards are. Open View and drag the Grid size slider toward the small grid for up to 10 columns, or toward the large one for as few as 2. From 6 columns the cards switch to a compact layout so they stay readable. Nebulis remembers your choice in this browser. The slider shows on tablets and computers; phones stay at 2 columns.
- Object cover image: choose how the picture is framed. Pick an image in Choose Gallery Image, press Frame image, then drag the box to move it and drag a corner to resize it. Nothing zooms until you move the box. The rotate button switches between a landscape and a portrait frame, so a tall object can have a tall photo. The library card and the object header both use your framing. Images with a saved frame show a Framed badge in the picker.

### Updated
- Reclassify object: search now finds an object by any of its names: NGC, IC, Messier, Caldwell or Sharpless number, or a common name. Typing "C20", "Caldwell 20" or "North America" all find NGC 7000, and pasting a Dwarf session folder name works too. Each result shows the catalog ID and the object's other names as colored tags, so you can tell which object you are picking. The search box is ready to type in as soon as the dialog opens.
- Catalog boards: the "Imaged" badge and the new in-frame badge are larger and easier to read. The text is now dark on the amber badge instead of white.
- FTP: updated the FTP library used for Dwarf sync to version 6.2.2.
- Library and Gallery: the filter, sort and group controls are now one row. Filters (type, telescope, status), Favorites, View (group, sort, grid size) and Add (upload, new observation) each have their own button. Active filters show as chips you can remove, and a reset arrow in each popover restores its defaults.

### Fixed
- Linked Folders: reclassifying an object no longer gets undone. Before, the next rescan, manual or scheduled, read the folder name again and put the files back under the old object. Reclassified linked files now stay where you put them, and linking the same folder again keeps the change too.
- Gallery: images from a linked folder now show in the Gallery. They were skipped before, so a linked object could look empty there. They also appear in the cover image picker, and they leave the Gallery as soon as you unlink the folder.
- Sharpless catalog: Sharpless objects with no entry of their own showed a position 15 times too far east on the Sharpless board, which also threw off best-time and planning results. The position is now correct.

## 2.1.1 (284) - September 26th, 2026
### New
- Linked Folders: if Nebulis runs on the same computer that holds your session files, link a folder instead of copying it into the library. Nebulis reads your images where they already are. Manage them under Settings -> Storage -> Linked Folders.
- External Archive: keep a verified backup of your library on a disk you can unplug or on an SMB network share. Turn it on under Settings -> Archive (off by default). Choose a schedule, optionally delete archive copies after a set number of days, and optionally remove local sub-frames once they are copied and checked. Every file is verified after copying, and you can browse the archive and restore from it.
- Library Health: a new scan under Settings -> Cleanup finds missing files, objects whose folder is gone, and layout mismatches. Nothing changes until you press a repair button. Repairs never delete image files, and objects whose folder is gone go to the trash, where you can restore them.

### Updated
- Night mode: colors that still showed through (blue, green, and so on) are now red, so the whole app stays in night colors.
- Navigation bar: on screens narrower than 1024 px the menu is behind a hamburger button, with a drawer that adapts to orientation. (thanks [@jjmartres](https://github.com/jjmartres))
- Library: objects remember the popular name from your folder name. A folder called "C 1 - Polarissima Cluster" gives the nickname "Polarissima Cluster", which shows on the object card and in Gallery search.
- Processed images: admins can drag a finished image onto the Processed tab, or use the new button on each image, to mark it as processed.
- Add Telescope: now a step-by-step wizard with import presets.
- Import: simpler import screen for files and folders.

### Fixed
- Import: two different files with the same name from the same night no longer overwrite each other. The second gets a distinct name.
- Import: folders like M16_Ha or M31_mosaic now import as their own object under the base object's card, matching telescope sync.
- Import: deeply nested folders (for example Astro/2025/Clusters/Globular/Old/M92) now resolve to the right object instead of a category folder name.
- Import: a browser upload with no date in its name or metadata now keeps its file modified date instead of the upload day.
- Thumbnails: previews no longer stay blank when the data folder path includes a hidden folder (for example ~/.nebulis).
- Calibrations: attaching a second flat set no longer detaches the first, so multi-filter rigs can attach Ha and SII flats to the same object or night. (thanks [@jjmartres](https://github.com/jjmartres))
- ZWO ASIAIR: a sync no longer freezes at "Copying Calibration frames" on a corrupted, endlessly repeating folder structure, and it stops early if the ASIAIR drops off the network. (thanks [@jjmartres](https://github.com/jjmartres))
- Sync: Cancel now stops the calibration and RESTACKED archive steps right away.

## 2.1.0 (282) - September 20th, 2026
### New
- Localization: the web app is now available in German, French, and Spanish (Settings -> General -> Language), AI-translated and not yet checked by a native speaker. If you spot a wrong or awkward phrase, or want to contribute a language that isn't listed, open a pull request against the public GitHub repo (nebulis-app/nebulis) - src/locales/CONTRIBUTING-TRANSLATIONS.md walks through exactly what to change and how. You can also send translation feedback to support@nebulis.app.
- Calibrations: a new top-nav section (optional) groups your bias, dark, flat, and flat-dark frames by exposure, binning, gain, and sensor temperature, with one-click ZIP downloads per group, an expiry flag for old dark/bias sets, and the ability to attach flats to the object or night they belong to. (Settings -> Telescopes) (thanks [@jjmartres](https://github.com/jjmartres))
- Processing Projects: archive your Siril or PixInsight working project (.zip, up to 20 GB) from an object page, with upload progress, cancel, download, and delete. (thanks [@jjmartres](https://github.com/jjmartres))
- Library: objects get a manual Processing status (Unprocessed / Processing / Processed) with a matching filter. (thanks [@jjmartres](https://github.com/jjmartres))
- Catalogs: catalog objects now suggest filters for color and mono cameras based on object type. (thanks [@jjmartres](https://github.com/jjmartres))
- Sky Forecast: an hourly imaging window table (clouds, seeing, Moon, humidity, wind, dew risk) and a Light pollution tile (Bortle class, auto-filled) now sit under tonight's hero, with the same Bortle tile in the Planner's weather popup. (thanks [@jjmartres](https://github.com/jjmartres))
- Planner: a Varied mix button spreads targets across nebulas, galaxies, and clusters instead of just the best scorers, and each target has an arrow that expands its altitude chart in place.
- Library: object pages get a Reclassify option (the "..." menu) for fixing a target whose designation was ambiguous or wrong on import, with an option to remember the fix for future imports.
- Image viewer: Gallery and Processed Images get a fullscreen button and a Rotate button (90° steps, view-only).
- Dwarf: timelapse and video clips are now imported, grouped into their own "DWARF Videos" object.

### Updated
- Planner: the target list and details dialog are less cluttered, with peak altitude shown as a short "88° · 04:50" and the details dialog leading with Add to Tonight.
- Navigation bar: the top nav now sizes itself to the room it actually has instead of shrinking labels past eight items, and a newly turned-on item lands next to where it belongs instead of always at the end.
- Navigation bar: you can now hide/show ANY item on the top menu bar, and re-arrange them (Settings -> General -> Navigation Bar)
- Observations: the List view now pages through your observations instead of loading them all at once.
- Planner: quick-adding a target with the "+" button now avoids the Moon the same way "Plan My Night" already does.

### Fixed
- ZWO ASIAIR: flat-dark frames (Autorun/FlatDark, Plan/FlatDark) were never fetched during a live sync, so they never reached the Calibrations library. They are archived now. (thanks [@jjmartres](https://github.com/jjmartres))
- Catalog filters: supernova remnants now show up consistently as nebulas across the Planner, Catalogs board, and library breakdown.
- Settings: the Data Sources note now says what's actually sent (site coordinates for weather and light pollution, object names for catalog lookups).
- Storage: on macOS, free space now counts purgeable space (like local Time Machine snapshots) as free, matching what Finder and Disk Utility show, instead of reporting hundreds of gigabytes less than what's actually available.
- Fixed several popups and dialogs not closing on Esc, and the Planner's altitude chart nudging the details dialog as its caption changed length.
- Navigation bar: labels now stay full size whenever they fit between the logo and the telescope status pill, instead of tightening unnecessarily on windows that had room to spare.

## 2.0.2 (263) - September 15th, 2026
### Updated
- Added a prewarm task for calendar view observation thumbnails to speed up rendering on mobile clients
- Added a Gallery toggle to Settings -> General -> Navigation bar, so the Gallery menu item can be hidden from the top nav the same way Forecast, Planner, Catalogs, and Help already can. (thanks [@jjmartres](https://github.com/jjmartres))

### Fixed
- ZWO ASIAIR: light frames from a real ASIAIR were not recognized, so imports landed on one undated, oddly-named object instead of being grouped by night. Filenames are now read correctly. (thanks [@jjmartres](https://github.com/jjmartres))
- ZWO ASIAIR: multi-word object names (for example IC 5146) did not match the catalog. They match correctly now. (thanks [@jjmartres](https://github.com/jjmartres))
- MacOS: Start Service in the menu bar could silently do nothing on newer versions of macOS (27), with no error message and nothing in the logs. It now double-checks that the service is really running and retries a different way when it isn't.
- Mosaic captures from a SeeStar (where the filename places "mosaic" before the object name) were imported as an unrecognized object with no coordinates instead of being matched to the catalog. Fixed, and existing mosaic objects affected by this are repaired automatically.
- Other minor bug Fixed and security improvements

## 2.0.1 (256) - September 7th, 2026
### New
- Sky Forecast: the "Upcoming Nights" outlook now covers three nights instead of two. The third night is about three days out, so its card is dimmed to show it is less certain.
- macOS and Windows: "View Logs" in the menu bar (macOS) or taskbar (Windows) opens a live log viewer. Follow the server log as it's written, clear it, or save a copy to send with a support request. On Windows the viewer now opens right away and stays responsive while a large log streams in, reads and parses off the UI thread, and no longer re-checks the log path (which meant launching a helper process) on every refresh.
- Docker: set the `LIBRARY_DIR` environment variable to keep your image library on a separate disk or mount, apart from the database and settings. While it is set, the library location is fixed by the deployment and cannot be changed from the app. See the Docker README.

#### Updated
- Import to Library: the "import in place" folder picker now has an "Or enter a path" box. Network shares and mapped drive letters never appear in the drive list (a mapped letter exists only in your own Windows sign-in session, and Nebulis runs as a service), so type the share's network path, like \\server\share\folder, to import a library straight off a NAS. Recently used paths are remembered.
- Import to Library: a path that can't be read now says why. A mapped drive letter, an offline share, and a share the Nebulis service isn't allowed to sign in to each get their own message and the fix, instead of a generic "cannot read that folder".

### Fixed
- Library location: added "Reset to default folder". If the drive or path your library lived on is gone for good, this points the library back at its built-in folder. Before this, a database copied from another machine could leave the library pointing at a path that does not exist on the new machine, with no way to fix it from the app.
- macOS: the app no longer opens the web UI window on its own every time the server starts.
- Observation location maps were blank in 2.0.0. They switched to Esri tiles, but the server's security policy still blocked that tile host. 
- System Log: the next and previous page arrows did nothing. Paging through the log works now.
- System Log: a settings change listed every setting name each time you saved, even the ones you didn't touch. It now lists only what changed.
- A telescope reached by name (for example seestar.local) that was powered off could hang status checks for up to half a minute and stall page changes while it did. Name lookups are now capped at 2 seconds, the last known address is reused, and only one check runs per telescope at a time.
- Saving Settings could hang when the service that names a location from its coordinates was slow or unreachable. It's capped at 5 seconds now and never holds up the save.
- The import history table grew without limit. Every background scan added a row per object even when nothing was imported. Empty scans no longer add rows, the old ones are cleared once on upgrade (real imports are kept), and anything past a year is trimmed nightly.
- Catalog image downloads from Wikipedia and NASA had no timeout, so one stalled server could freeze catalog prefetch until a restart. Each download is now capped at 20 seconds.
- A corrected catalog image pack could not fix an already-downloaded picture. When a pack is reissued with a fixed image, that image now replaces the old one instead of being skipped because a file was already there.

## 2.0.0 (253) - September 4th, 2026
### Important
- The Forecast menu bar item is now hidden by default as you can open the forecast from the Planner page no. You can re-add it Settings -> Navigation Bar.

### New
- Added ZWO ASIAIR support (beta): pick "ZWO ASIAIR (Beta)" when adding a telescope and connect over its network share or by plugging in its USB stick or microSD card. Autorun, Plan, and Live captures all land on one library object; darks, flats, and biases go to the archive, not the library.
- Added support for the Seestar S30 Pro and new Seestar S50 Pro.
- Added Sharpless to the Catalog library.
- New more comprehensive Help page with guides and screenshots and new About page (Settings -> About).
- System log for admins (Settings -> System Log): a searchable history of sign-ins, user changes, telescope/device changes, syncs, and settings changes.
- Guided Tour: Launches automatically on a new install. Replay it anytime from Help -> Start The Guided Tour.
- Dwarf: Archive viewer (Settings -> Telescopes) browses archived calibration folders and their aggregate size/count, with a path you can copy into external stacking tools.
- Dwarf: combined "RESTACKED" images now import as regular library objects, added automatically as processed images.
- Dwarf: Star Trails captures now import as their own library object.
- Gallery: added a telescope filter, matching Library.
- Database backups: Nebulis now snapshots its database automatically just before applying an update, so you can roll back without losing data. Manage backups, or make one yourself, at Settings -> Storage -> Backups; restore steps are in docs/DOWNGRADE.md and a RESTORE.txt saved alongside them.


### Updated
- Planner: redesigned around picking a night. A two-week strip shows each night's forecast rating, Moon phase, and plan status; the schedule reads the weather forecast with a rating strip and per-hour popups, shows twilight/Moon shading and a live time marker, and turns empty stretches into fillable gaps.
- Planner: add a target with one tap and it's placed at its best free time automatically. Scheduled blocks now show the object's photo.
- Planner: now works properly on phone and tablet, with separate Targets and Schedule tabs. On iOS and Android the schedule's top block is a single quiet line (date, dark window, Moon, site) instead of a heavy floating card.
- Settings (iOS and Android): reorganized. Appearance is now one "Theme" menu, Observing Sites moved into Location, and the separate Gallery section is gone (its toggle lives in Library). Toggle explanations now sit behind (i) buttons instead of blocks of text.
- Object page: "more actions" now includes "Sync all sub-frames" (pulls every night's raw frames) and exporting all sub-frames into a single flat "lights" folder for tools like Siril.
- Object page: now centers on your best photo, with totals (observations, last shot, integration time, frames, processed versions), a Tonight panel (worth setting up? peak altitude, best months), and the ability to star a favorite.
- Sky Forecast: rebuilt around tonight: one score, the Moon at its real phase, a night ribbon covering twilight/clouds/Moon-up hours/visibility, a "best window" readout, and a cloud-cover trend for upcoming nights.
- Sky Forecast (iOS and Android): the hero leads with the current hour's score and verdict, falling back to tonight's outlook, and the best-window card now folds in Moon phase, illumination, and sunset/sunrise. Removed the rating legend, source credit, Moon rise/set line, stat cards, and the duplicated Moon percentage.
- Catalogs: more curated entries, search now matches any of an object's alternate catalog names, and descriptions come from one place, so Messier, Caldwell, and Herschel 400 all show a write-up right after import, even offline, instead of sometimes staying blank.
- Observations: opens on nights out, objects, and a clickable year chart. The calendar opens on your most recent night with each day's photo; removed the duplicate list that used to sit under it.
- Session page: now built around the photo you took, with object, sky conditions, and location shown directly instead of behind a Details tab. Adding an observation now opens in a popup instead of a separate page.
- Session page: a night that captured only video (lunar/planetary timelapse) now plays that video instead of showing "No images captured"; its card on the object page marks it as video instead of borrowing the object's photo.
- Star Trails sessions: hid actions that don't apply to them (Compare, Combine, constellation).
- Backup Status: rebuilt with a cleaner banner showing whether your library is current, last sync time, reachable telescopes, and recent activity, plus live progress/rate/time-left while syncing; each telescope card shows its last sync and whether it syncs on its own.
- Backup Status: a failed or canceled sync gets its own panel with the full error. "Files left on the telescope" has an info button listing filenames a page at a time; "files belonging to deleted sessions" links to a restore list so the next sync brings them back.
- Image viewer: now matches the rest of the app (black stage in every theme, arrows on the image itself), sized to the picture instead of the screen, and shows processed images (not just raw frames) with more reliable FITS handling.
- Satellite trail detection and identification: now works correctly on wide-field and non-SeeStar rigs (ASIAIR, generic SMB telescopes), using the image's real plate scale and orientation from its FITS WCS header instead of assumptions sized for a SeeStar's narrow field, and searching the whole exposure instead of just its first instant.
- Maintenance: nightly maintenance is now one on/off switch, with a manual "run now" (Settings -> General).
- Library, Gallery, Catalogs, Observations, Planner, Sky Forecast, and Backup Status banners now have a deep-sky photography hero image behind them.
- Light mode reworked for better contrast throughout.
- Settings: completely redesigned, with better grouping, descriptions, and organization.

### Fixed
- The observation section tabs (Images, Subframes, Processed) no longer show a stray scrollbar to the right of the row.
- A FITS thumbnail that had not finished rendering, or failed to render, could stretch an invisible click target across the page and swallow clicks on other controls.
- An observation whose location was missing from the server response took the whole page down instead of showing no location.
- The top navigation bar's background was being painted behind other navigation regions on the page, including the changelog's version list.
- The sync details popup on the Backup Status page (the "i" icon on a sync history row) rendered as a broken full-screen black overlay instead of the standard dialog.
- The Southern Ring Nebula artwork was NASA's two-panel instrument comparison, so a white divider ran down the middle of any banner using it. It's now the NIRCam panel on its own.
- Some declination values (like -05° 23′ 28″) lost their arcminutes and arcseconds when displayed, showing -05° 00′ 0.0″ instead. Fixed on both the object and observation pages.
- The Moon on the Sky Forecast page drew every phase as its complement, so a 4% crescent showed as an almost-full disk. It now matches the reported illumination at every phase.
- The Observations year chart showed back/forward arrows even with nowhere to go. They now appear only when they lead somewhere.
- The telescope filter's icon overlapped its own label in Safari, which clamps padding on a native dropdown. The control no longer relies on that.
- The Moon's rise and set times were cut off on the Planner and Sky Forecast panels ("Sets 10:12 PM" showed as "sets 10:1"). They now have room and wrap instead of truncating.
- A new Moon was drawn with almost no edge, so it disappeared into the panel behind it on Planner and Forecast. It now carries a visible rim and sphere shading at every phase.
- An observation could show the wrong telescope (for example a SeeStar night labeled Dwarf). It's now read from the imported files themselves, which each record the scope that captured them, instead of a single per-night value that could go stale; existing mislabeled nights self-correct the next time the object is opened.
- The "Download" button on an object page now goes through a signed, expiring link instead of an open URL, so a whole-object export can no longer be pulled by anyone on the network without signing in.
- Planner (iOS and Android): the schedule used the phone's current GPS location instead of the observing site you set up, so the same night could differ by device. It now uses the site as the source of truth, matching web and Sky Forecast; GPS is only a fallback when no site has coordinates.
- The Sky Forecast could get stuck on "forecast unavailable" for up to an hour, most often right after the server started or woke from sleep, because an empty weather result was being cached and served to every client. Empty forecasts are no longer cached, the fetch retries quickly, and Retry now recovers immediately.
- Sky Forecast (iOS and Android): the hero's second line read "Tonight averages 72" with no unit (72 was the visibility score, not a temperature). It now shows the overnight temperature range and average cloud instead, and forecast temperatures throughout the app follow the Temperature Unit setting.
- The observation location map (Session page and Observations world map) showed a tile watermarked "API KEY REQUIRED" instead of the actual map, because the tile provider (CARTO) had locked its free basemap CDN behind a paid API key. Map tiles now come from Esri, which is free and requires no key.
- The satellite catalog download from CelesTrak timed out constantly. It was fetching about 20 separate lists on every server start, several of which CelesTrak rejects, which is the exact pattern CelesTrak blocks a server's IP address for (once blocked, every request silently times out for days). It now makes a single request, stops immediately if CelesTrak declines it, backs off for hours instead of retrying in a tight loop, and shows the reason in Settings -> Catalogs. A recent snapshot of the catalog now ships with the app, so trail identification works out of the box and keeps working through an outage.


## 1.5.2 (211) - August 9th, 2026
### Updated
- Folder picker: wider, shows more folders at once, no longer cuts off long paths.
- New Star and Comet filter chips, plus an Unknown chip for objects with no resolved type.
- Editing an object's type now suggests types already in your library as you type. You can still enter a new one.
- Deleted objects and observations are listed in Settings -> Storage -> Trash, where you can restore them to re-enable syncing.
- A processed image now becomes an observation's primary picture automatically (object page, calendar, observation page) instead of requiring manual selection. Applies only to browser-displayable formats (JPG, PNG, TIFF); XISF/FITS/PSD still show the stacked image.
- Gallery page: processed images now appear alongside raw ones (sparkle badge), with a "Processed only" toggle. Planetarium mode has the same toggle next to Favorites. Settings -> General can default either to on.

### Fixed
- Stacked images with long file names, most often from DWARF sessions, failed to load in the viewer with "This image could not be loaded."
- The image viewer's thumbnail strip now shows as many tiles as fit the screen, instead of a fixed count with a "+N" button.
- Objects typed "Star" were incorrectly filed under the Solar System filter.
- Editing an object's details didn't update the library grid or type filters until the next import.
- Objects that Wikipedia and SIMBAD can't resolve were looked up again on every server start and import, forever. Failed lookups now wait before retrying.
- The server no longer trusts a client-supplied IP header by default, which could bypass rate limiting and login lockout on the common setup with no reverse proxy in front. Opt in with `TRUST_PROXY=1` only if you run one.
- Two endpoints used for sub-frame download ZIPs skipped login entirely.
- Telescope online/offline status and cached file listings could bleed between two configured devices when one went offline.
- A folder import interrupted mid-copy (crash, power loss) could leave a stuck partial file that later imports mistook for a real one.
- A disk cleanup pass could delete a file an import was still writing, if the two overlapped.
- A one-off failure listing a telescope's files no longer aborts the whole import; it retries once first.
- Several actions failed silently with no feedback: deleting an object or observation, archiving/deleting/syncing a telescope, and saving or deleting a watermark preset. They now show an error message.
- The nightly catalog-pack and app auto-update checks could each run twice at once, risking a corrupted partial download. Both now run at most once at a time.
- Boot-time library repairs no longer delay the server from accepting connections.
- The admin API key is now encrypted at rest instead of stored in plain text.
- `GET /auth/me` now rejects a revoked device token or a token issued before a password change, matching every other authenticated endpoint.
- Reassigning a telescope's sessions to another one could leave the Gallery showing stale data.
- USB imports were capped at the same low concurrency tuned for SeeStar's weak SMB server. A locally mounted drive now downloads faster.
- A Dwarf session folder with an unparseable name silently became a garbage-named library object. It now logs a warning instead.

## 1.5.1 (208) - August 5th, 2026
### New
- Cancel a manual import or an automatic backup while it is running.
- TIFF images now get thumbnails and previews, so a Dwarf's img_stacked_all.tif appears in the grid instead of only as a download card.
- Sub-frame sync says "Already up to date" when every frame for the session is downloaded. It used to report no sub-frames found.

### Updated
- The SMB share name field accepts a folder inside the share, for example "Server/MyWorks". Windows, macOS, and Docker read it the same way.
- Folder uploads no longer need room for two copies. Each file leaves the temporary area as soon as it lands in your library.
- Import checks free disk space before it starts and says how much is needed, instead of filling the disk and failing partway through.
- Settings -> Storage shows how much space unfinished uploads are holding, with a button to free it (this is temporary for cleanup and will be removed in a future release)
- The subframes tray fills the row and says how many of the session's frames it is showing, instead of stopping mid-row with a "+N" tile.
- API endpoints are now rate limited.

### Fixed
- Observations: a session stored with one folder per session showed your default site as its location, on both the observation page and the map, even when the images recorded where they were taken. Imports since 1.5.0 use that folder layout, so most recent sessions were affected.
- Observations: conditions were fetched for your default site rather than where the images were actually taken. Affected sessions correct themselves the next time weather is refreshed.
- Observations: the location picker only offered saved observing sites, so an image taken somewhere you have not set one up looked like it came from a site you never chose. It now offers "From image data" and uses it when the images carry a location. Picking a site still overrides it, and you can switch back.
- Observations: the place name under the map showed only the city the first time you opened a location, then "City, State" on every later visit.
- Sub-frames are FITS only. A Dwarf writes a preview JPG beside every frame and both were counted.
- Sub-frame sync into a session-folder library saved a second copy of each frame at the object root instead of in the session folder. It also found nothing for objects whose catalog id differs from the telescope's folder name, for example "C 5" against IC342.
- Planner: an object your horizon profile blocks all night was reported visible from dusk.
- Folder import: two folders that resolved to the same name collapsed into one entry in the review step, so the session dates you chose for one of them were ignored.
- Device pairing: an approved pairing code stayed redeemable indefinitely instead of expiring.
- Gallery image and catalog paths are now checked for traversal, and slow filename matching patterns were tightened.
- Connection errors on a custom SMB share called it a telescope and gave advice about power and Wi-Fi, which does not apply to a NAS or a PC. They now say server and point at the address, the machine being on, and SMB sharing being enabled.
- The Hostname / IP Address field accepted anything, so "10.0.1.5/SeeStar/" saved without complaint and then failed every connection. It now takes a hostname or IP with an optional port and says which half belongs in which field. The server enforces the same rule, so onboarding and the API get it too.
- A canceled or failed folder upload left its files behind for 24 hours, in one reported case 125 GB on the system drive. The space is freed right away now, and the unattended cleanup runs hourly against a 6 hour cutoff.
- Dwarf FTP logs in as "anonymous" with no password by default.
- Telescope connections read "Wi-Fi" or "USB" everywhere. A DWARF showed "FTP" on the Settings page and "Wi-Fi" on Backup Status for the same connection.
- The connection tag stayed lit after a telescope stopped responding, because it showed whether an address had been saved rather than whether the telescope answered. It now dims when the telescope goes offline.
- A DWARF with both Wi-Fi and USB listed only "1 USB" on its Settings row. Both are counted.
- Pasting a full smb:// address into the share name field reported "not reachable on the network", pointing at the telescope address when the share name was the problem. It now says which part belongs in which field and blocks saving until it is fixed.
- Windows: a share name that included a folder was rejected with "Path traversal detected" even when the folder was inside the share.
- macOS: a share that was already mounted, for example one you opened in Finder, failed with "SMB connection failed". Nebulis looked for the existing mount by an address that included the password, which the system mount list never contains. Mounts Nebulis did not create are also no longer unmounted at shutdown.
- macOS: connection errors say what went wrong. A missing folder, an already-mounted share, and a real network failure all reported "Connection failed".
- macOS: the SMB password was written to the server log in plaintext when a mount failed, because the system tool echoes its command line in the error. Passwords are removed before logging now. Delete logs/server.log if you would rather not keep the older entries.

## 1.5.0 (201) - August 2nd, 2026
### New
- DWARF telescopes can now import over Wi-Fi via their built-in FTP server.
- Observations: added a Map view showing where each observation was taken, from FITS GPS and manual site tagging.
- Moved .fit rendering for mobile clients server-side, for better performance.
- Processed Images now accepts XISF, FITS, PSD, XCF, and camera RAW alongside JPG/PNG/TIFF. Formats a browser can't preview get a download-only card. Upload limit raised to 2 GB.
- Observing Sites: define multiple locations, each with its own coordinates, minimum altitude, and sky mask. Switch sites from the Planner and Forecast pages, manage them in Settings, and retag past observations. Available on web, iOS, and Android. (Settings -> Sky -> Observing Sites)
- Import: added an "Archive everything" option that copies every file on the device as-is, folder structure and all, including sub-frames, rejected frames, logs, and unrecognized types. Files Nebulis can't display are still stored and downloadable (Settings -> Hardware -> Add/Edit Telescope).
- Library: new imports now give each session its own folder and keep the file names your telescope gave them, instead of sharing one folder per object with names rewritten to avoid collisions. A "Reorganize library" button converts existing objects to the new layout; files are moved, never deleted (Settings -> Storage -> Folder layout).

### Updated
- Observations: added a List view alongside Calendar and Map, showing every observation in one sortable table of object name, catalog id, and date. Unlike the calendar it is not limited to a single month.
- Observations: Share now matches whichever view you're on. Calendar still shares a branded month card; List shares the table as it's currently sorted (as an image or plain text); Map shares an image of the map you're looking at, tiles and site markers in the same place, size, and color as on screen.
- Observation page redesigned around tabs (Images, Subframes, Processed, Details) instead of stacked stat tiles and split panels. Images and Subframes now use the full page width, and capture info, conditions, and location live together under Details.
- Telescope sync now shows what it left behind and why (import settings, rejected frames, deleted sessions, unreadable Dwarf folders), live during the sync and saved to Sync History.
- Import no longer creates objects from non-observation folders (CALI_FRAME, DWARF_DARK, RESTACKED, etc.); the review screen shows how many were skipped.
- Object ZIP downloads now include your uploaded processed images, under a processed/ folder.
- Image viewer: zoom now works in real image pixels, so the percentage means what it says and a new 1:1 button shows one image pixel per screen pixel. Scroll wheel and trackpad pinch zoom toward the pointer, double-click toggles fit and 1:1, and the image can no longer be dragged off screen.
- Image viewer: added keyboard shortcuts (F to fit, 1 for actual size, + and - to zoom, Home and End for first and last, D to download) alongside the existing arrow keys and Escape.
- Image viewer: the header now shows what the frame actually is (object, sub count, exposure, filter, capture time, file size) with the filename underneath, instead of just the filename.
- Image viewer: images either side of the current one are loaded ahead of time, and the grid thumbnail fills the frame while the full image arrives, so navigating no longer shows an empty pane.
- Image viewer: the toolbar now wraps to its own row on phones instead of overflowing, and the thumbnail strip's "+N" markers are buttons that jump through long sub-frame lists.

### Fixed
- Compare and Download All now include every variant of an object (for example a Mosaic captured on a different night). Previously both only looked at the base object, so Compare could show the same observation on both sides and Download All could silently skip dates that only existed under a variant.
- Image viewer: deleting a processed image left it on screen with a dead thumbnail until you closed the viewer.
- Image viewer: deleting sub-frames down to the last remaining FITS file closed the viewer instead of showing that file.
- Image viewer: deleting a file did not refresh object file counts elsewhere in the app.
- Image viewer: arrow keys moved between images instead of adjusting the FITS stretch slider when it was focused.
- Image viewer: Escape closed the whole viewer while a delete confirmation was open, instead of dismissing the confirmation.
- Image viewer: the page behind the viewer scrolled, Tab moved focus into it, and screen readers were not told a dialog had opened.
- Image viewer: the "use arrow keys" hint sat permanently over the thumbnail strip and was unreadable in light mode. It now appears briefly and goes away.
- Sharing an image no longer opens a mail draft containing a network address that only works on your own network. It uses the system share sheet where available and copies the image or link otherwise.

## 1.4.2 (193) - July 18th, 2026
### New
- Import Files: choose "Folder on this computer" to import straight from a folder on the same machine running Nebulis, no browser upload needed.
- Import Files: drag in a folder that already lives on the computer running Nebulis and it's detected automatically. The primary action switches to importing it in place with no upload, and uploading the files stays available as a fallback.
- Added a setting to control how sessions that cross local midnight are grouped (Settings -> General -> Group sessions by observing night). An 11pm-1am session now counts as one night on the calendar by default; turn it off to go back to splitting by calendar date.
- Gallery: customize which filter chips show on the top row. Pick any object type or curated group to pin, or clear back to defaults.

### Updated
- Object page: when a session has a stacked FITS file but no stacked JPG, the stacked FITS now renders in the main image slot instead of showing "No stacked image".
- Folder import now reports how many files were skipped and why, instead of just showing a lower file count than expected.
- Imports run noticeably faster: downloads now pipeline instead of running one at a time, thumbnail generation happens in the background instead of blocking each file, and local/USB copies stream directly instead of loading the whole file into memory first.
- Enhanced Debugging (Settings -> Danger -> Debug Logging) now also captures telescope profile and import settings for easier troubleshooting.
- Import: Stacked FITS now selected to import by default, you can always disable on your telescope if you do not want pre-stacked FITs files imported from your telescope. 

### Fixed
- MacOS MenuBar App: fixed a red "Bootstrap failed: 5: Input/output error" message that could linger next to the green "Running" dot after an update. The service was actually running fine; the error was left over from a startup retry and now clears itself once the service is confirmed up. 
- Planner: sessions planned from Android could sort out of order compared to ones planned on web or iOS; timestamps now sort correctly regardless of which device created them.
- Planner: "Plan My Night" could mix a partial location override (latitude without longitude, or vice versa) with your saved location and place the plan at the wrong spot; it now requires both together.
- Import: one unreadable Dwarf session folder no longer stops the rest of that import run. The failure is logged against that object and the run continues.
- Import: closing the sub-frame sync dialog no longer cancels a different, unrelated import that happened to be running or waiting at the same time.
- Import: fixed the import lock getting stuck as "in use" after a failed import, which required a restart before you could import again. A watchdog now also clears any lock left stuck for more than 6 hours.
- Import: fixed a bug where certain import paths could overwrite session/telescope tags or bring back deleted sessions for objects the run never touched.
- Import: importing a single object without explicitly choosing a telescope no longer fails with "No telescope was selected" when the object already has one attached.
- Import: hardened file and path handling, a literal "%" in a filename or a malformed response from the telescope could previously cause an import to fail or write a file to the wrong folder.
- Telescope status: the "connected" indicator no longer turns green for a custom SMB share that answers on the network but can't actually be read. The indicator now reflects whether the last real access to the share succeeded, not just whether the host is reachable, so it stays consistent with what a sync will actually do.
- Import: a sync that fails to reach or read a share now writes the error to the normal log instead of only appearing with debug logging turned on. Previously an import could quietly pull nothing with no error in the log or an obvious sign of what went wrong.

## 1.4.1 (180) - July 11th, 2026
### New
- Added functionality to move Library to a Network Share via UNC path. (Settings -> Storage)
- Added Option to use Catalog Naming Scheme for on-disk folder structure, for example creating folder for C5 when running an import instead of IC342. This setting is NOT retroactive (Settings -> General -> Prefer Caldwell Naming).
- Import Files and New Observation windows now let you choose which telescope the files were captured with, so those sessions show up correctly in the calendar right away.

### Updated
- Added km/h option under Settings for Wind Speed (Settings -> General)
- Removed "Include FITS files" from library import option, stacked/processed FITS files are always imported. User has option to select import subframes from Import window.
- No longer rename Dwarf subframes if they are properly formatted. Those that do not contain a date field will be renamed to prevent conflicts.
- Enhanced Debugging (Settings -> Danger -> Debug Logging)

### Fixed
- Resolved bug where post upgrade "Install and relaunch" would only relaunch menu bar app and not back-end Node.js app, which caused pairing and connectivity issues.
- Async filesystem bug that locked Node process for 1+ minutes if mounted drive or Seestar was unavailable.
- Library mover process would fail at verifying migration due to Apple hidden ._DS file(s)
- New Observation was wiping the telescope tag off an object's other sessions every time you logged a new one.

## 1.4.0 (177) - July 3rd, 2026

### New
- Catalog — Review the entire Messier, Caldwell, and Herschel catalogs and track your progress through them. One-click button to create a plan for unimaged catalog items.
- QR code device pairing — connect a new Android or iOS device by scanning a QR code for easier setup.
- Planner: Share your plan — export tonight's schedule as an image card or copy a plain-text summary to paste anywhere.
- Planner: Copy from previous night — reuse last night's plan as a starting point for tonight.
- Added ability in Settings -> Appearance to toggle most top menu items on/off. 
- Added ability to share directly form an opened image.


### Updated
- Planetarium: music toggle — mute or unmute background music without leaving the slideshow.
- Planner: Plan My Night — Two-step wizard that picks objects based on tonight's visibility window, schedules them, and lets you preview the result before saving.
- .fit files rendering now in color!
- Sub-frame download filter — when combining and exporting subframes, you can now choose which type of subframe to export (LP Filter, IRCUT, etc).
- Planner has a fresh new look with updated colors and a cleaner layout.
- Added ability to pan within a zoomed in image using click/drag (before was only trackpad)
- Cleaned up some objects on the Observation and Library Page (Moved Compare Function).

### Fixed
- Gallery type filters (Nebula, Galaxy, Cluster, etc.) now correctly show all matching objects — "Dark Nebula" appears under Nebula, "Spiral Galaxy" under Galaxy, and so on. 
- Re-importing an object no longer overwrites a custom folder name or brings back a previously deleted session.
- Fixed bug on Account/User page where admin could remove theirselves from being an admin. 
- Bug Fixed, performance, and security updates



## 1.3.2 (157) - June 17, 2026

### Heads-up: your library object count may go down
- This release recognizes when the same target was captured under different catalog names and **merges them into a single object**. For example C30 and NGC 7331, SH2‑298 and NGC 2359, or "Lunar" and "Moon" used to appear as separate cards in some scenarios, now they're combined. As a result, your total object count can drop after updating.

- **Nothing is deleted.** All observations from the merged entries are combined under the one object, and their image files are moved into the canonical object's folder automatically on first launch (you'll see "moved … to …" lines in the server log). Folder names are also normalized (e.g. "NGC 7331" → "NGC7331"). This runs once at startup; if you don't see it take effect, fully quit and relaunch the app.

### New
- Cross-catalog object merging — the same object imported under different designations (Messier ↔ NGC/IC ↔ Caldwell ↔ Sharpless, plus Moon/Lunar and Sun/Solar) is now combined into one library entry instead of showing duplicate cards.
- "Also known as" — an object's detail page now lists its other catalog designations (e.g. NGC7000 shows C20, Sh2‑117).
- Smarter library search — searching a catalog name like "Messier", "Caldwell", or "Sharpless" lists every object you own in that catalog (so "Messier" now includes M81 even though it's named "Bode's Galaxy"); "messier 81" also works. Searching any single designation (e.g. C30) finds the object under its primary name (NGC7331) and vice‑versa.
- Planner timeline expanded - Timeline now spans sunset→sunrise (full dark window), with the astronomical dark period shown as markers rather than clipping to it.
- Timezone handling overhaul — Timezone data now flows consistently through planner, forecast, and all date/time displays.

### Bug Fixed
- Library/processed images — Processed images now move along with their observation when the observation is moved; per-session counts are cleaned up properly.
- Planner timeline precision — Snap interval reduced from 15 min → 10 min; default block duration changed to 60 minutes.
- Planner timeline width — Enforced a 10‑hour minimum timeline width so short dark windows don't compress the view into unusability.
- Planner object overlap — snapToGrid simplified by removing the unused nightStart parameter (part of the overlap fix).
- Weather forecast timezone — Forecast times now display in the observer's configured timezone (not the server's), derived from the Open‑Meteo API response instead of app-level settings.
- High-latitude / midnight sun — When astronomical darkness never occurs (e.g. northern summer), falls back to nautical twilight for forecast conditions and planner dark‑window calculations.
- SunCalc edge case — Guard against Invalid Date from SunCalc when computing forecast astronomical conditions.

## 1.3.1 (149) - June 12, 2026

### New
- Nightly Maintenance (Settings, General): the server runs upkeep tasks each night at a time you choose. Pre-caches Planner thumbnails for tonight's visible objects, checks for catalog pack updates, clears junk files from the library, and pre-warms the weather forecast. Each task has its own on/off toggle.
- "Run now" button next to the scheduled time to run the enabled tasks immediately.

### Updated
- Planner timeline extends across the full dark window and scales to your screen height for a clearer view of when objects are up.
- Favoriting an object now updates instantly instead of waiting on the server.

### Bug Fixed
- When the telescope or network share is offline, file operations now fail fast instead of hanging. Previously a bulk import against an offline host could stall on a timeout for every file.
- Planner objects no longer overlap the displayed time.

## 1.3.0 (142) - June 3, 2026

### New
- Planner tool: Object sky traversal simulation. Select an object in planner (click on i), hover across elevation to see how the object moves throughout sky.
- Library and Gallery: sort dropdown (Name, Latest/Oldest observation, Most sessions, Recently imported) with localStorage persistence.
- Dwarf Mini telescope support across the full stack (kind detection, walker, USB enumeration, FITS defaults, presets).
- Thumbnail pre-generation with concurrency and warmingThumbnails progress exposed to UI.
- Satellite catalog: 8 new Celestrak constellation groups (Kuiper, Qianfan, Planet, Iridium NEXT, Spire, cubesat, Globalstar, Orbcomm).
- Satellite catalog: archive range tracking (oldest/newest TLE snapshots) with UI status card in Settings.
- macOS Legacy Build (12.x).
- macOS Intel Build (13+).

### Updated
- Light*_.jpg files are no longer imported when "Sync sub-frames" is checked under telescope configuration on Seestar telescopes. *note* temporarily added option under Settings -> Danger to find and automatically delete pre-existing Light_*.jpg's.
- Re-arranged some menu items (Satellite TLE Data, Delete Database) for clarity.
- Backup status page: shows thumbnail generation progress.
- SMB transport validation: isDwarfKind() prevents adding SMB to Dwarf profiles (USB only); fixed missing profile variable in transport update route.
- Starlink TLE fetch: removed dead Celestrak URL (returns 403).

### Bug Fixed
- Folders with more than 2,000 items would fail to upload on the 2,001st item.
- On manual uploads/imports, do not import video files.
- Files larger than 200MB failed to upload.
- PlanCalendar: sessions grouped by calendar date, not evening key.
- Settings Danger section: text confirmation replaced with proper modal dialog.
- Fixed Planetary_Photo import parser bug. Individual planetary photos are now extracted into their own object folder.
- Fixed "Popular" catalog (bumped to v4) to fix "Moon" catalog entry which had Saturn as reference image.
- Fixed date parsing bug on images manually stacked in Seestar app.

## 1.2.1 (121) - May 31, 2026

### New
- Added link to full release notes on "version update" popup.

### Bug Fixed
- Fix Solar and Lunar imports from Seestar. They will now import correctly into library.
- Catalog pack now downloads automatically on first server startup.
- Fixed onboarding screen layout on low-resolution screens. Configuration elements no longer go off-screen. Restructured telescope setup screen for initial onboarding to optimize vertical screen real estate.

## 1.2.0 (104) - May 23, 2026

### (New) Choose where your library is stored
- Pick a folder on any connected drive (internal, USB, or external) to hold your imported images and sub-frames. Set it during first-time setup or later in Settings, Storage. The default location is unchanged.
- Moving an existing library copies every file to the new drive, verifies the copy, then switches over. Your original files are never deleted. After it finishes, the app shows the old location so you can remove that copy yourself once you have checked the new one.

### (New) In-app updates
- Check for and install updates from the menu bar (macOS), system tray (Windows), or Settings, General (web UI).

### (New) Pre-built catalog image packs
- Hubble, Caldwell, and popular DSS2 reference images are downloaded automatically after installation. No longer scraped one by one on first use, so catalog images appear immediately rather than filling in over time.
- Added Sharpless (SH2) catalog pack.

### (New) Import Process
- Importing from main library page now does a much better job at auto-discovering directory structure and auto mapping to sky object. New process is click import -> point to directory -> review mappings, complete import.

### (New) User account recovery
- Process to recover username/password if you have local access to the server. Documentation coming soon.

### (Fixed)
- SMB connection stability improvements.
- Dwarf telescope label was showing incorrect model.
- No longer rename FITS files on import from DWARF.
- Windows installer desktop .lnk creation versus .bat file launcher.
- FITS file thumbnails on observation page are now resized to actual thumbnails to reduce loading time.
- You can now set a processed image as the "primary" image for an observation.
- Satellite Identification for DWARF3 should default to using current location (LAT/LONG), versus trying to use OBS-LAT/OBS-LONG header from FITS file which is only available on Seestar.
- Added logic to hide "Seestar" section under Settings->Storage unless you have a Seestar added as a telescope.

## 1.1.0 - May 18, 2026

### (Updated) Planner Tool!
- Drag/Drop objects onto a timeline.
- Alerts for objects close to moon during observation period.
- Ability to configure visible sky to track object observability.
- Plan out future days.

### (Updated) Telescope management
- Moved library functions (what to import) under each telescope configuration in hardware.
- Seestar via USB support. Added selector for SMB and USB on telescope creation.
- Track Seestar with UUID written to .nebulis.dat file on root of Seestar drive. Allows for automatically linking a single telescope via USB AND SMB. Can be disabled in settings, but linking SMB and USB telescope will not be supported.
- Condensed telescope settings.

### (Updated) Backup Process
- Backup process now states which devices it is syncing from, and via what method (SMB or USB).
- Backup history reflects what device an object was synced from and via what method (SMB or USB).

## 1.0 (14) - May 14, 2026

### Library & Images
- Browse and search library of imaged astronomical objects.
- Object detail with catalog data, imaging history, and multiple processing variants.
- Filter by object type and constellation.
- Mark objects and images as favorites.
- Side-by-side image comparison with interactive slider.
- FITS file viewer with stretch/scaling controls.
- Image editor with crop, rotate, and brightness/contrast.
- Upload and store custom gallery images.
- Merge sessions from multiple nights into one observation.
- Download sessions as ZIP files.

### Import & Telescope
- Connect to ZWO SeeStar telescopes via SMB.
- Import from local folders or file uploads.
- Automatic background import on a configurable interval.
- Selective sync (JPGs, FITS, sub-frames, videos, thumbnails).
- Multiple telescope profiles (SeeStar S50/S30, Dwarf, custom).

### Observation Planning
- Tonight's targets sorted by altitude and visibility window.
- Real-time altitude curves for any object.
- Wishlist with priority levels and notes.
- Moon phase, twilight, and darkness window display.
- Custom horizon profile (36-point azimuth mask).
- Filter by constellation, type, and minimum altitude.

### Weather & Forecast
- 3-day hourly cloud cover, seeing, and transparency forecast.
- Night quality score with breakdown.
- Moon rise/set and usable darkness hours per night.

### Catalog
- Browse and search full Messier, NGC, IC, Sharpless, and Caldwell catalogs.
- Background prefetch of Wikipedia descriptions and sky survey images.
- Cross-reference between catalog and your library.

### Satellite Trail Detection
- Automatic satellite trail detection in FITS images.
- Per-image result caching with manual re-scan option.
