# Nebulis: User Guide

---

## Overview

**Nebulis** is a self-hosted library and observing companion for smart telescopes and imaging rigs. It copies the pictures off your telescope over your home network or a USB cable, sorts them by object and night, and helps you plan the next one.

Nebulis reads the folder layouts of **ZWO Seestar S30 and S50** (including the Pro models), **DWARFLAB Dwarf II, Dwarf 3, and Dwarf Mini**, and **ZWO ASIAIR**. Captures from other rigs can join the same library too: share a folder over SMB in the layout Help describes under **Custom SMB sources**, or link a folder where it is.

### Key Benefits

- Browse all of your captured deep-sky objects in a visual library
- See what to image tonight, and how the night looks, on the Home page
- Grade every sub-frame you capture and keep only the good ones
- Stack your sub-frames and process the result into a finished picture
- Plan future sessions with tonight's best observable targets
- Check the weather and sky forecast before heading outside
- Upload your own processed images alongside the originals
- Track every session with notes, a logbook and equipment records
- Share albums and objects as links served from your own server
- Control a Seestar, or follow an ASIAIR or DWARF 3, from the Control page
- Download or archive your data by object or session

### Typical Use Cases

- Reviewing last night's images after an observing run
- Checking which objects are worth imaging tonight
- Comparing image quality between sessions of the same object
- Keeping an observing log with notes, a logbook and the weather of each night
- Maintaining a wishlist of targets you plan to image in the future
- Archiving and organizing years of smart-telescope captures in one place

---

## Getting Started

### System Requirements

- A modern web browser (Chrome, Firefox, Safari, or Edge; current versions recommended)
- A supported device: a ZWO Seestar S30 or S50 (including the Pro models), a DWARFLAB Dwarf II, Dwarf 3, or Dwarf Mini, or a ZWO ASIAIR. Other telescopes work through a folder shared over SMB, or a folder the server can read
- Nebulis running on a computer or server that can reach the device
- **Seestar:** network file sharing (SMB) enabled on the device (enabled by default)
- **Dwarf:** the telescope's Wi-Fi active. Dwarf models share their storage over FTP rather than SMB, so the computer running Nebulis must be joined to the telescope's own Wi-Fi, or on the same network as the telescope if you use station mode
- **ASIAIR:** reach its storage over SMB, or plug its USB drive into the computer running Nebulis. ASIAIR has no FTP server

> **Note:** Nebulis is a self-hosted application. It runs on a computer you control, not in the cloud. Your images never leave your local network unless you choose to download and share them yourself.

### Accessing the Application

1. Open your web browser.
2. Open the address of the computer running Nebulis (for example, `http://192.168.1.100:8080`).
3. The address will be provided by whoever set up the application on your network. If you set it up yourself, check the terminal or server log for the URL.

### Creating an Account / Signing In

**First-time setup:**

When no user account exists yet, Nebulis runs in open mode and lets you get started immediately. An onboarding prompt will appear, guiding you to create the first (admin) account.

1. Enter your **email address**, **username**, **display name**, and a **password**.
2. Click **Create account**.
3. Your account is now the administrator account.

**Signing in (returning users):**

1. Click **Sign in** on the login screen.
2. Enter your **username** and **password**.
3. Click **Sign in**. You will remain signed in for 30 days before needing to log in again.

**API key access:** If your administrator has configured an API key for automated access, you do not need a personal account. Contact your administrator for details.

**Signing in with single sign-on (OIDC):** if your administrator has turned on single sign-on, the login screen has a **Sign in with ...** button under the password form. Passwords keep working either way.

- **Same email:** if your Nebulis account has the same email as your account at the provider, and the provider marks that email as verified, the button signs you straight in the first time and links the two. Each email can belong to only one Nebulis account, and an account with no email can't sign in this way. An administrator sets emails under **Settings -> Account -> Users**. This includes administrator accounts.
- **Link by hand:** otherwise sign in with your password once, open **Settings -> Account -> Single sign-on**, find **Your sign-in** and click **Link ... account**. You can unlink it there too, and an administrator can unlink it under **Settings -> Account -> Users -> Edit**. A removed sign-in is only linked again by hand. Everyone sees that section; only administrators see the provider settings above it.
- If you don't have an account, your administrator can add you, or turn on **Create accounts for new sign-ins**, which gives a new sign-in a Viewer account.
- Resetting an account's password (from the web or with `--reset-password`) signs it out everywhere and removes its linked sign-ins and API keys. An account that never had a password keeps them.
- After the first sign-in, Nebulis follows the link, not the email, so changing your email at the provider doesn't move your sign-in to another account.

#### Setting up single sign-on (administrators)

Open **Settings -> Account -> Single sign-on**.

1. In your provider, create an **OpenID Connect** application of the confidential (web) kind, with a client ID and client secret.
2. Copy the **Redirect URI** shown in Nebulis (`<public URL>/api/v1/auth/oidc/callback`) into the provider's allowed redirect URIs.
3. In Nebulis, enter the **Issuer URL**, **Client ID** and **Client secret**, and check **Public URL of this server**. It must be the exact address people open Nebulis on, including the port, and the address behind your reverse proxy if you use one.
4. Click **Test connection**, then turn on single sign-on and **Save**. The test only checks that the provider can be reached; the client ID, secret and redirect URI are checked at the first sign-in.

Scopes default to `openid profile email`. **Sign in by matching email** is off by default and only works when your provider reports the email as verified. Turn it on only if your provider checks that people own the email they register with, or anyone could register someone else's address, an administrator's included, and be signed in as that person. Authentik before 2025.10 reported every email as verified; later versions report none as verified unless you add a scope mapping. Matching is not used with a plain `http` provider on your network. Your own account needs an email before you can turn email matching on; set it under **Settings -> Account -> Users**. Provider notes:

| Provider | Issuer URL looks like | Notes |
|---|---|---|
| Authentik | `https://auth.example.com/application/o/<slug>/` | Provider type OAuth2/OpenID, client type Confidential. Select a signing key: tokens signed with the client secret are refused. |
| Authelia | `https://auth.example.com` | Add a client under `identity_providers.oidc.clients` with `token_endpoint_auth_method: client_secret_basic` and the redirect URI. |
| Keycloak | `https://kc.example.com/realms/<realm>` | Client authentication on, standard flow on. |
| Pocket ID | `https://id.example.com` | Create an OIDC client; turn on PKCE if offered. |
| Google | `https://accounts.google.com` | A Web application OAuth client in Google Cloud. |

Open Nebulis at the same address you entered as the public URL (for example always `http://192.168.1.20:8080`, not sometimes `http://localhost:8080`). The sign-in button moves you there if you are on another address, and linking tells you to switch. With an `https` public URL, single sign-on cookies are marked secure; set `NEBULIS_COOKIE_SECURE=1` so password sign-ins are too. A provider on plain http works (for a home network), without email matching, and Settings warns about it. The iPhone, iPad and Android apps don't have a **Sign in with ...** button yet: connect them with the QR code in **Settings -> Account -> Devices** from a browser where you are signed in. The Apple TV keeps using its pairing code.

---

## Main Features

---

### Home

**What it does:** Nebulis opens on a board of widgets for tonight, your library and your telescope. It starts with tonight's forecast, the next clear night, what to shoot, the Moon, your last night, processing, catalog progress, events, recent captures, system health and Control.

**When to use it:** As your starting point each day, to see whether tonight is worth it and what to shoot.

**Step-by-step:**

1. Click **Home** in the navigation menu, or open the address of your server.
2. Click a picture to open it full screen. **Shoot tonight** lists up to ten targets, and an administrator can plan one into tonight from its row or tile.
3. Open the dashboard menu beside the title and choose **Edit widgets** (**Customize a copy** on a ready-made board) to add, remove, move and resize widgets, and drag **Tile size** to change how large they sit. **Add widget** shows optional widgets such as Tonight's targets with Shuffle, Hour by hour weather and Light pollution.
4. The dashboard menu beside the title has ready-made boards for **Tonight** and **Gallery**, and **Telescope** once you have added a Seestar. Choose **New dashboard** to make your own, up to ten. **Done** saves your changes and **Cancel** discards them.

### Search from anywhere

Press **⌘K**, or **Ctrl+K** on Windows and Linux, on any page. The magnifier in the top bar does the same. Type an object, a date such as `Nov 3`, a page or a setting, and press **Enter**. It also runs actions, such as a sync or a change of theme.

---

### Library

**What it does:** Holds all of your imaged deep-sky objects. Library has three tabs: **Objects**, **Gallery** and **Albums**. Objects shows a card grid. Each card shows the object's best image, its name, type and constellation, and how many sessions you have for it.

**When to use it:** To get an overview of your whole library and open any object.

**Step-by-step:**

1. Click **Library** in the navigation menu. The **Objects** tab loads automatically.
2. Use the **search bar** to find an object by catalog ID, common name or constellation (for example, "M31", "Andromeda" or "Cygnus").
3. Use the toolbar: **Filters** (object type, telescope, status, and **New** for objects whose first night is recent), **Favorites**, **View** (group, sort, grid size and Grid or Mosaic layout) and **Add** (upload files, or log a new observation).
4. Click the **heart icon** on a card to mark it as a favorite. Click **Favorites** to show only favorites.
5. A **New** badge marks an object whose first night is recent: 7 days by default, which you can change in **Settings -> Library**. **Newest first night** is one of the sort options.
6. Click any card to open the **Object Detail** page for that object.

Search, filters, sort, grouping and layout stay in the address, so a filtered view can be bookmarked or shared. Old Gallery links still work.

---

### Projects

**What it does:** Keeps the pictures you are making in one place. A project is a set of nights of one object. It does not copy any files: the frames you keep or reject, the goals and the finished pictures belong to the object, so a project always agrees with the object page.

**When to use it:** When you are collecting data for a picture over several nights, or want to see what you have imaged and not used yet.

**Step-by-step:**

1. Click **Projects** in the navigation menu, then **New project**. Choose an object and its nights. With **Add new nights automatically** on, nights you image later join the project.
2. On a night's page, or in a night's **…** menu on the object page, use **Add to project**.
3. Open a project to review each night's frames. **Stack** combines the project's nights. **Export** makes a ZIP for PixInsight or Siril, or downloads the sub-frames.
4. Beside the nights you see how high the object gets tonight and through the year, your goals, and about how many more nights they need. **Plan** adds the object to tonight's plan. **Get sub-frames** copies the frames from the telescope when they are not on the server yet.
5. Under **Stacks and pictures**, choose **Use as final picture** for the one to show on the project's card. When it is a finished edit and nothing is left to do, the project says **Picture ready**.
6. Choose **Mark finished** to move the project to the **Finished** tab. Nothing is deleted, and **Reopen** brings it back.
7. The **…** menu renames or deletes a project, and can mark it finished at any time. Deleting it keeps every frame, picture, stack and goal.

Under **Stacks and pictures**, **Download** saves a picture's own file. For a stack that is the linear FITS, ready to stretch in Siril or PixInsight.

The **Not in a project** tab lists objects with sub-frames in Nebulis that no project includes. Each row shows the object, its last night, the time and number of those sub-frames, how far each filter's goal is, and **Up tonight** when it can be imaged tonight from your site. **Sort by** orders the list by latest night, most time, name or up tonight. Objects with pictures but no sub-frames have nothing to stack, so they are in a closed list at the bottom.

Projects made in the Mac app are kept on that Mac and do not appear here.

**Processing a picture** (administrators): choose **Process** on a project, or on a FITS picture under **Stacks and pictures**.

1. **Crop** cuts the edges off. Drag on the picture to draw a box, drag inside it to move it or pull a handle to resize it, then choose **Apply**. **Reset**, beside a step's title, takes that step back.
2. **Background** removes light-pollution glow and vignetting, with GraXpert when it is installed, otherwise with Nebulis's own method.
3. **Color** evens out the sky color and balances the star colors.
4. **Sharpen** takes back some of the blur from the telescope and the air, separately for the object and the stars.
5. **Denoise** smooths grain and color speckle, with GraXpert when it is installed, otherwise with Nebulis's own method, which is weaker. **Strength** sets how much. GraXpert takes several minutes on a large picture: you can leave the page, and it carries on.
6. **Stars** keeps the stars in check: shrink them in a crowded field, stretch them on their own with StarNet, or fix their colors. **Reset** clears this step.
7. **Stretch** brings out the faint detail. **Auto** puts the sky near black and balances the colors. Move **Sky brightness** and **Black point** to taste. A picture that is already stretched skips this step.
8. **Adjust** finishes the picture. Under **Light** are brightness, contrast and saturation, and **Auto** sets just those three: a little contrast and, on a pale object, more color. Under **Detail and sky** are local contrast, remove haze, darken the sky and faint red gas. **Reset** clears this step.
9. **Export**, at the top, saves a JPEG, a PNG or a 16-bit TIFF next to the stack, under the same nights. **View on** the object then opens it with your other processed pictures.

The steps are listed beside the picture, each with a small preview; a green dot marks the ones that change it. **Compare** shows the finished picture and the original with a line you can drag, **Fit** shows the whole result (click a spot to see it up close in the magnifier on the right, and set how close with its **−** and **+**, from 25% for a large object to 400%; drag inside it to look around), and **100%** shows it pixel for pixel. Pinch a trackpad or touch screen to zoom in either view (or hold Cmd or Ctrl and scroll, or use **+** and **−**), drag to move around, and double-click to switch between fitted and full size. The histogram and a line of facts about the stack (integration time, frames used, star width, missing calibration) sit alongside.

**Undo** and **Redo** are at the top, and **Reset all** clears every step. **Snapshots** keeps up to 30 named versions of a picture: save one, hold it to see it, compare it with the picture you have now, or go back to its settings.

The stack itself is never changed, and your settings are kept for the next time you open it.

**Auto process** at the top does the recommended steps at once, in the Natural or Vivid look its button names (change it with the arrow beside it): it trims the edges of a Nebulis stack that few frames reached, then sets background, color, denoise, stretch and stars. Brightness and contrast that you set under **Adjust** are kept. A picture opens with everything but denoise already applied.

**Processing tools (optional).** Install [GraXpert](https://graxpert.com/) on the computer running Nebulis, not the one showing the page. **Settings → Library → Stacking and processing** shows whether it was found, and takes the full path if it was not. The `GRAXPERT_PATH` and `STARNET_PATH` environment variables work too. Under Docker, programs on the host are not visible inside the container: mount the program's folder into it and set the variable. Neither tool publishes an ARM Linux build, so on those computers the built-in methods are used.

---

### Object Detail

**What it does:** Shows everything about a single imaged object: its nights, frames, processed pictures, tonight's visibility and your goals and notes.

**When to use it:** After selecting an object from the Library, when reviewing a target in depth.

**Step-by-step:**

1. Click any object card in the Library to open its page.
2. The **banner** shows the object's name, its status and the telescopes you used, its other names, and a row of figures: nights, integration, frames and processed pictures. The star adds it to your favorites.
3. The **Tonight** panel, beside the banner or under it on a narrower window, says whether the object is visible from your observing site and when it is best to image. It shows how high it climbs and when, or where it is right now, an altitude curve with the Moon, how long it stays above your minimum altitude and the best months. The filter recommendations below it suggest which filters suit this object and tonight's Moon.
4. The tabs gather everything you have of the object: **All**, **Sub-frames**, **Nights** and **Processing files**. **Processed**, **Telescope** and **Videos** tabs appear when you have any. On a phone, an empty **Processing files** tab is left out; open it from the **⋯** menu.
5. On **All**, cards beside the pictures show your **Projects**, your **Integration** goals, the **Next good night** and the **Facts** (magnitude, distance and angular size). On a phone they sit above the pictures, one line each. **More about this object** opens the type, constellation, coordinates and description. **Season, with the weather** is under the pictures.
6. The **Integration** card shows the time you have shot through each filter and a bar toward its goal. Press **Set a goal**, or **Goals**, to change it.
7. The **Nights** tab lists every night you imaged the object, newest first, with its images, frames, integration, quality and calibration. Click a night to open its **Observation Detail** page.
8. The **Processed** tab shows your finished pictures large, with their nights and integration time when Nebulis knows them.
9. Use the status in the banner to mark an object **Not yet processed**, **Processing** or **Processed**. Starting a project sets it to **Processing**. The **Processing files** tab keeps your Siril or PixInsight project file with it.

**Actions:** the page has **Add observation**, **Plan**, **Share** and **More actions**. **Share** has **Share with a link**, **Print / PDF**, **Print as a page** and **Make a book**. **More actions** holds **Compare**, **Sync sub-frames**, **Combine subs**, **Stack**, **Export for stacking**, **Framing & Mosaic**, **Download**, **Reclassify object** and the object tools. **Change image** picks the picture shown on the card.

If you prefer the older page, a grid of observations, choose **Classic** under **Settings -> Library -> Object pages**. Classic may be removed in a future version.

---

### Observation Detail

**What it does:** Provides a full inspection of one imaging session (one night of one object): its pictures, every sub-frame with its quality, the conditions, your notes and the logbook.

**When to use it:** After an observing run, to review what you captured, check quality, add notes, or manage files.

**Step-by-step:**

1. Open an object, then click a night on its **Nights** tab.
2. The top of the page shows the night's picture, its date, the integration time, the frames stacked, the exposure and how many frames are in your library. **That night** shows how high the object was, which hours your frames cover, the weather and the Moon. Click **All conditions** for the rest. The arrows at the top right go to the object's previous and next night.
3. The filled button is the next thing to do for this night: get the sub-frames, review them or stack them.
4. The tabs hold **All**, **Sub-frames**, **Processed** and **Videos** where the night has them, plus **Telescope log** and **Logbook**. **All** shows your processed pictures, the pictures from this night and the object's other nights. FITS files are folded away at the bottom. The cards beside them show your frames, projects, and the place and setup.
5. Click any picture to open it in the full-screen viewer, with **Fit** and **1:1** zoom, favorite, share, download, and **Annotate**, which marks the objects in the picture with rings and names. On a raw frame, press **K** to keep it or **X** to reject it.
6. The **Sub-frames** tab scores every raw frame. Opening a night measures it in the background and keeps the results. See [Frame quality](#frame-quality).
7. Click **Add a note**, or the note already there, under the date to record your **Personal rating**, **Seeing**, **Bortle class**, **Location**, **Equipment** and free notes. Nebulis shows the Moon's illumination for the night beside them.
8. Use **Add image** to attach your own finished picture (from PixInsight, Photoshop and so on) to this night.
9. **Share** holds **Share picture** and **Print / PDF**. The **More actions** menu holds **Move to another object** and **Delete session**. Administrators also get **Export this night**, which opens the same window as **Export for stacking**, with this night already selected.

---

### Gallery and Slideshow

**What it does:** The **Gallery** tab of **Library** puts every frame in one grid. The **Slideshow** button in its header plays your pictures full screen, with a crossfade between them and a slow Ken Burns pan and zoom.

**When to use it:** To browse every picture at once, or to show your library as a presentation.

**Step-by-step:**

1. Open **Library -> Gallery**. It starts with a tile for each type of object you have imaged. Pick a type, or press **All Images**.
2. In the grid, search by object name, turn on **Processed** to see only your finished pictures, or **Favorites** for the ones you marked. **View** has the sort order and the layout. **Back to types** takes you back.
3. Click any thumbnail to open the full-screen viewer, with **Fit** and **1:1**, favorite, share, download and **Annotate**. A filmstrip along the bottom jumps between the object's pictures.
4. Click **Slideshow**. Each picture is shown for about 9 seconds, with a 2.5 second crossfade.
5. In the slideshow, **Space** plays or pauses, the arrow keys move between pictures, **F** toggles fullscreen and **Esc** exits. You can switch between **All Images**, **Favorites** and **Processed**, favorite the current picture, and mute the music.
6. Choose how each picture moves under **Settings -> Library -> Slideshow**: **Ken Burns**, **Zoom out** or **Mix**.

---

### Observations

**What it does:** Shows every night you have imaged, in two tabs: **Nights** and **Retrospective**.

**When to use it:** To see what you observed on a date, review your history over time, or look back on a year.

**Step-by-step:**

1. Click **Observations** in the navigation menu. It opens on **Nights**.
2. The header totals objects, observations (one object on one night with a picture, as in the Library), nights out and files. Observations leaves out nights logged without pictures; nights out counts them.
3. The **Calendar** view lays out every session on the day it happened, with a thumbnail and time for each object. Nights you planned in the Planner show next to what you shot.
4. The **List** view is a sortable table of every session by object, catalog ID and date. The **Map** view plots every session by where you observed from.
5. Filter any view down to one telescope with the scope dropdown, or to one rig (an optical setup such as Native or Reducer 0.75x) with the **Rig** filter.
6. Click any session to open its **Observation Detail** page. **Share** hands someone a read-only link.

**Retrospective** looks back on a year or any stretch of your imaging: the hours, the nights against the weather, the objects and the pictures. Pick this year, last year, the last 12 months, or your own dates. Everything comes from your library. **Print** keeps the page as it is, to paper or a PDF.

**Logbook.** On a night's page, open the **Logbook** tab, pick **Observation**, **Problem** or **Note**, type a line and press Enter. The **Logbook** page lists every night's entries, and its menu item is hidden at first: turn it on under **Settings -> General -> Navigation bar**.

---

### Planner

**What it does:** Builds tonight's schedule target by target, and shows conflicts and free time as you go. It ranks objects by how well they are placed, based on your location, the Moon and your telescope's field of view.

**When to use it:** Before an observing session, to decide what to point your telescope at and when.

**Step-by-step:**

1. Click **Planner** in the navigation menu.
2. Make sure your observing site is set under **Settings -> Sky -> Observing sites** (latitude, longitude, timezone). The Planner needs it to calculate object positions.
3. Search or browse the **Targets** list on the left. Each target shows its magnitude, constellation and when it peaks tonight. Click **+** to drop it onto the **Night schedule** on the right. Nebulis picks a time window; drag a block's handle to move it, or use the day picker to plan any of the next two weeks.
4. The **View** menu above the list sorts targets by **Best this night** (well placed and worth shooting) or **Most good hours** (longest time high in a dark sky).
5. Click a target to open its card: rise and set times, tonight's altitude curve and a bar chart of its best months. Comets and asteroids do not have the monthly chart.
6. Two targets in the same window sit side by side, a sign you have overbooked the night. Drag one to a free slot or remove it.
7. The header sums up the night: a score, the Moon's phase and illumination, and how many objects are visible. It also says whether broadband or narrowband filters suit tonight's Moon.
8. **Plan my night** builds a schedule from your targets. It reads the hourly forecast, leaves cloudy slots empty and says which. It skips small clusters and nebulas inside other galaxies unless they are well known or you set an integration goal for them. You can still add those by hand.
9. A scheduled block shows how much was captured, for example "1h 40m / 3h". A block that ended less than a day ago with nothing imported yet shows **Awaiting import**.
10. **Run**, at the top, sends the plan to a Seestar or to a DWARF 3 (see [Control center](#control-center)). For a Seestar, choose the exposure time before you start it.

**Moon warnings.** Each block is checked against the Moon. A block is red when it is closer than Plan My Night would go: about 15 degrees from a new Moon, 25 degrees at a quarter Moon and 35 degrees from a full Moon. It is amber out to about 25, 55 and 85 degrees. Blocks marked narrowband are only amber out to about 15, 28 and 40 degrees.

**What the ranking weighs, from most to least important:** height in the sky, time visible inside the [imaging window](#dark-and-the-imaging-window), brightness, when it peaks, and size against your telescope's frame.

Your wishlist is on **Explore**, next to Discover and Catalogs. See [Explore](#explore-finding-something-to-photograph).

---

### Forecast

**What it does:** Says when tonight is clear, with a score from 0 to 100 and the astronomical facts and weather behind it.

**When to use it:** To decide whether tonight, or one of the next nights, is worth going out for.

**Step-by-step:**

1. Click **Forecast** in the navigation menu. It is hidden by default, so turn it on under **Settings -> General -> Navigation bar** if you do not see it. The same forecast also shows on **Home**.
2. The headline says when it is clear, for example **Clear from 9:40 PM to 2:10 AM**, and whether the weather models agree. The score under it is how clear the sky is, less a little for moonlight, twilight, haze and fast upper wind (the Moon counts only while it is above the horizon), with a word: **Bad**, **Poor**, **Fair**, **Good**, **Great** or **Ideal**.
3. The [imaging window](#dark-and-the-imaging-window), sunset, sunrise and the best window sit alongside it. The ribbon below shows sky quality through the night, so you can see when it gets good.
4. Under **Nights ahead**, a card for each of the next few nights gives its score, clear hours, how well the models agree, and the cloud, humidity, wind and rain. The chart below shows the chance of a clear night for two weeks.
5. If you have more than one observing site, the location picker in the top right switches the whole forecast between them.
6. Cloud cover is the average of six weather models from Open-Meteo. Haze comes from Copernicus. 7Timer's seeing is shown as a rough guess and does not change the score. An internet connection is required.

> **Tip:** "Seeing" is atmospheric steadiness, not cloud cover. A clear night with poor seeing still produces soft stars.

#### Dark and the imaging window

The imaging window is the part of the night Nebulis counts as tonight. The forecast score, the best window, the Planner, Explore and the clear-night alert all use it. Nebulis works it out from the date and your site's position, by how far the Sun is below the horizon.

| What you see | The Sun is | What it means |
|---|---|---|
| **Full dark** | 18 degrees or more below the horizon | No sunlight is left in the sky. The window starts here unless your site says otherwise. |
| **Nautical dark** | at least 12 degrees below | A little twilight still lights the sky. Used when full dark never comes or lasts under two hours, or when your site is set to start here. North of about 48 degrees, and as far south, that includes the weeks around midsummer. |
| **Bright night** | 9 degrees below, but never 12 | The window is the time the Sun is more than 9 degrees down. Deep sky is still possible, above all emission nebulas through a narrowband filter. No clear-night alert is sent. |
| Not called dark | less than 9 degrees below | No window. On a bright or nautical night, these hours count only if you move the window's start or end into them. |

A night can be dark and still be a poor one. Clouds, the Moon and light pollution do not move the window. Clouds, the Moon and twilight count in the score: a full Moon takes up to 35% off while it is above the horizon. Twilight takes nothing off with the Sun 15.5 degrees down, about a sixth at 12, a third at 11 and nearly everything at 10. A narrowband filter loses far less to both. Your light pollution (Bortle) class does not change the score.

**Change the window.** Administrators can edit a site under **Settings -> Sky -> Observing sites**. Under **Imaging window**, set **Starts from** to **Astronomical night (Sun at -18°)** or **Nautical night (Sun at -12°)**. Narrowband filters cut much of the twilight glow, so nautical night often works with them. **Start, minutes after dusk** and **End, minutes before dawn** move either end: a positive number makes the window shorter and a negative one makes it longer, from -180 to 360 minutes. The line below the boxes shows tonight's times.

**A night with no window** says why:

- **Too bright for deep sky tonight:** the Sun never gets 9 degrees down, around midsummer north of about 57 degrees and as far south. There is no score. The Moon and planets are still worth a look, and the forecast says when nautical dark returns.
- **The Sun does not set tonight:** inside the Arctic and Antarctic circles. There is no score.
- **Your site settings leave no imaging window tonight:** the sky is dark enough, but the start and end you entered leave no time.

The shading behind the night ribbon and the altitude charts, and the Sky events list, follow the real twilight, not your site settings.

---

### Frame quality

**What it does:** Measures every raw sub-frame and tells you which are worth keeping.

**When to use it:** After a night, to find clouds, trails and soft frames, and to choose what goes into a stack.

**Step-by-step:**

1. Open a night and look at its **Sub-frames** tab. Opening a night measures it in the background and keeps the results. To measure new nights as soon as they import, turn on **Analyze frames after import** under **Settings -> Library**.
2. Every frame gets a **score from 0 to 100** and a grade. The score is measured against the rest of the same night, or against the object's better nights with the same filter, exposure and telescope when those have been measured too. A **Bad** frame is one that is poor for that night, not one that fails a fixed standard.
3. Flags point out clouds, a faint frame, stretched stars, soft stars, satellite or plane streaks, shadows on the sensor, a **Blocked view** (a roof, a tree or a wall), no stars and noise.
4. Sort any column. **Width** is the stars' FWHM in pixels, **Elong.** is how much longer than wide they are (1.00 is round), **Signal** is how far the brightest stars rise above the noise, and **Object** is how plainly the photographed object shows.
5. Mark a frame **Keep**, **Reject**, or back to following its grade. In the picture viewer, press **K** to keep and **X** to reject. Select bad frames and discard them to free space.
6. When an object has frames you have not decided on, its page shows **Review 12 frames**, with your own number. It opens the night with the most of them. Only administrators see the button.

**Grades:**

| Grade | When a frame gets it                                              |
|-------|-------------------------------------------------------------------|
| Good  | Score 75 or more, with no flags                                   |
| Fair  | Score from 50 to 74, or any flag                                  |
| Bad   | Score under 50, or a severe problem: no stars, heavy cloud, plainly stretched stars, a very faint frame, or a roof, tree or wall in the view |

A **Blocked view** flag means the sky level jumps from place to place instead of changing smoothly. The frame is Bad when this object's other frames do not show the same thing. With too few frames to compare it is Fair, because a bright nebula that fills the view can look alike, so check it yourself.

Frames that have not been measured count as kept.

---

### Sky map

**What it does:** Shows tonight's sky from your site, drawn by Stellarium, with the objects you have imaged, your wishlist and the rest of the catalog. A **Universe** view places the same objects where they sit in the Milky Way and beyond.

**When to use it:** To see where a target is right now, how it moves through the night, and how it would sit in your telescope's frame.

**Step-by-step:**

1. Press **Sky map** in the **Explore** header, or add **Sky map** to the navigation bar under **Settings -> General -> Navigation bar**.
2. The **Sky** view shows the stars, constellations and your horizon. The list beside it shows your objects that are up. Drag the bar under the map to move through the night, and click an object for its altitude and a link to it.
3. Press the **Telescope** button to show your telescope's frame at the center of the map. Turn on **Show frame**, pick a telescope or saved rig, and set the rotation and the mosaic columns and rows. Move the sky under the frame, or select an object and press **Frame this object** to bring it under the frame and size the mosaic to it.
4. **Universe** places the same objects at true scale. Scroll or pinch to go from the Sun's neighborhood to the deep sky; the bar at the bottom shows their distances.

Nebulis works out the positions on your server. When you zoom in on a part of the sky for the first time, the server downloads the sky pictures for it from Stellarium and keeps them. Your location is not part of that request.

---

### Control center

**What it does:** **Control** runs a Seestar from Nebulis, shows an ASIAIR night read-only, and shows the plan stored on a DWARF 3. The Seestar controls work with every Seestar model on firmware 7.18 or later.

**When to use it:** To start and watch a Seestar session from your computer, or to follow a night on an ASIAIR.

**Step-by-step:**

1. **Control** joins the navigation menu once you have a Seestar, an ASIAIR (administrators) or a DWARF 3 under **Settings -> Telescopes**. With more than one telescope, pick it at the top of the page.
2. Press **Connect**. The telescope and the computer running Nebulis must be on the same network. An administrator sends the commands; everyone else can watch.
3. Check **Readiness** first. It lists the connection, battery, free space, Wi-Fi signal, polar alignment, the telescope's clock and more. Fix the red items first.
4. Type a name in **Go to**, or use **Browse the sky**, then set the exposure and the filter and press **Image**. Nothing moves until you press **Image**.
5. While it runs, the readout shows frames stacked out of frames asked for, the integration so far and how many frames were left out.
6. **Stop** ends the stack. **Stop all** ends the stack, a plan and a preview. The telescope keeps its pictures, so a session reaches **History** whether or not the page was open.
7. The **Plan** tab sends tonight's blocks from the Planner to the telescope. A plan cannot be paused: **Stop** ends it.

Nebulis drives a Seestar; the telescope takes and stacks its own pictures. The arm, the dew heater, auto refocus and sync are on the **Setup** tab.

**Planning for a DWARF 3.** Open the Planner's **Run** dialog, pick your DWARF 3, and choose the filter, exposure and gain for each block (only its built-in filters VIS, Astro and HO). Nebulis accepts a plan that starts within the next 12 hours. Close the DWARFLAB app first, since the DWARF serves one client at a time. After **Send**, the DWARF stores the plan and shoots it on its own, even with Nebulis off. Administrators only, web only.

---

### Albums and sharing

**What it does:** An album is a named set of pictures from your library. You can share an album, or an object's pictures, as a link served by your own server.

**When to use it:** To collect pictures for any reason, or to show someone a result.

**Step-by-step:**

1. Under **Library -> Albums**, press **New**. Add pictures from the picker, with **Add to album** on any picture, or by selecting several in **Gallery**. An album holds 100 pictures.
2. Drag to reorder, pick the cover with the star, play a slideshow or download a ZIP. A **smart album** fills itself from rules such as nebulas from this year, favorites or the best picture of each object.
3. To share, turn on **Share pages** in **Settings -> Sharing**. Without a **Public address**, links work on your own network only. To share outside it, enter a name such as `share.yourdomain.com` and point a Cloudflare Tunnel or a reverse proxy at Nebulis, keeping the host name. Do not forward a router port straight to Nebulis.
4. Open an album and press **Share**. Copy the link, pick 7, 30 or 90 days, choose a second language and publish. **Manage link** stops or changes it. The page shows the first 15 pictures with their capture and object details, re-encoded without metadata.
5. On an object's page, **Share -> Share with a link** gives its processed pictures and one telescope stack per night. With **Only share pages at this address** on, visitors who arrive by the public name see shared pages and nothing else.

Albums and smart albums work without sharing.

---

### Printable reports and books

**What it does:** Prints a night, an object or the logbook as a clean A4 sheet, or saves it as a PDF with your browser's print dialog.

**Step-by-step:**

1. **A night:** on a night's page, open the **...** menu and choose **Print / PDF**. The sheet has the integration per filter, the frames kept and rejected, the calibration each group of lights gets, the conditions, your notes and the night's logbook.
2. **An object:** on an object's page, **Share -> Print / PDF** gives the integration per filter against your goals, and every night with its figures.
3. **The logbook:** on the **Logbook** page, **Print / PDF** prints the entries as they are filtered there.
4. **An object as a page to keep:** **Share -> Print as a page** gives the picture as large as the page allows, what the object is, and the nights spent on it with the Moon and the weather. Pick the picture, the page size (A4, A5, US Letter or square), a light or dark page and what it shows. Nothing on it says where you imaged from.
5. **A book:** under **Library -> Albums -> Books**, put several objects together as a book with a cover, contents, an optional introduction, a chapter per object and an index. Add objects one by one, or a whole catalog, year or everything imaged at once. A book is saved, so you can print it again after new nights.
6. **The look of a book:** pick a style (Photo book, Observing record or Simple album), then change what you like. **Whole book** sets every page: the cover, the picture layout, how many pictures each object gets, its story, facts, notes and nights, the opening and closing pages, and sections. **This page** changes one object: its layout, pictures, crop, captions, a before and after, and its opening line. **Use book default** undoes it. The **Print check** lists what to look at before you order. A book made earlier keeps its look until you pick a style.

---

### Calibrations

**What it does:** The **Calibrations** page lists the darks, flats, bias and flat darks your telescopes saved, and shows which nights have no matching set.

**Step-by-step:**

1. Turn on **Calibrations** under **Settings -> General -> Navigation bar** if you do not see it. Calibration frames are copied during a sync while **Sync calibration frames** is on for the telescope.
2. **What's missing** lists the darks, flats and flat darks or bias that the nights of the last 7, 30 or 90 days have no set for, matched the way **Export for stacking** matches them. Open a line to see its nights.
3. Flats only match lights shot at the same focal length, so flats taken with a reducer never calibrate a night without it.
4. To delete a set, press the trash can at the end of its row and confirm. Frames read from a linked folder are never deleted.

---

### Plugins

**What it does:** Lets a tool that runs on its own read Nebulis, such as an agent that reviews your nights or a bridge to another app. It gets its own key, limited to what you approve. A plugin key only reads: it never changes anything and never reaches users, keys, storage or server settings.

**Step-by-step:**

1. Start the plugin first, as its own instructions say, and get the address of its manifest, or the manifest's text. A tool that only reads Nebulis with its key, such as a script, has nothing to start: a manifest of a few lines is enough.
2. Open **Settings -> Plugins** (administrators), click **Add a plugin**, paste the address, or choose **Paste the manifest** and paste the text, then click **Read the manifest**. Nebulis shows each thing it asks to read, with the reason. Uncheck what you do not want to give.
3. Click **Install**. Nebulis shows the plugin's key once: copy it into the plugin.
4. Each plugin shows whether it answers, when it last called and every call it made in the last 7 days. You can pause it, give it a new key or remove it at any time.

---

### Storage

**What it does:** Shows where your library lives on disk and helps you reclaim space.

**When to use it:** To understand your disk usage, move the library, or remove files you no longer need.

**Step-by-step:**

1. Go to **Settings → Storage**.
2. **Location** shows the data directory and library location, and lets you move the library to another disk.
3. **Cleanup** shows sub-frame usage by object and can purge sub-frames you no longer need. Stacked images and thumbnails are kept.
4. **Archive** copies your library to an external disk or a NAS. Your library keeps its files, unless you turn on cleanup.
5. **Linked folders** reads a folder you keep elsewhere, and **DB Backups** manages copies of the database.

The archive holds pictures, not your notes, accounts or settings. To copy everything, or to move to a new computer, see [Back up, restore and upgrade](BACKUP.md).

---

### Syncing and Backup status

**What it does:** Copies new files from your telescope into the library, and shows the history of every import.

**When to use it:** After connecting your telescope and triggering an import, to watch progress.

**Step-by-step:**

1. Click the **telescope icon** in the top bar. It shows how many telescopes are currently online, and lists each one with a **Sync** button and a **Sync all** option.
2. Click **Open backup status** to see the **Backup status** page. It keeps a row for every import with how many files moved, how long it took and any errors.
3. Files you have already imported are skipped, so running a sync again is safe. The first import copies everything, so give it a few minutes.
4. To sync on a schedule, turn on **Auto-import** for the telescope in **Settings -> Telescopes**.

---

### Alerts

**What it does:** Sends a message to your phone or a chat channel when something happens: a clear night is coming, imaging stopped, an import finished.

**When to use it:** When you want to know about a night without keeping Nebulis open. Only administrators can set it up.

**Step-by-step:**

1. Open **Settings -> Alerts** and press **Add channel**. Use an ntfy topic, a Discord or Slack channel, or a webhook.
2. Choose the events for that channel. The help under each one says when it is sent.
3. Send a test message.
4. Under **Clear night ahead**, set when Nebulis checks the forecast, how many clear hours you want and how much cloud still counts as clear.

For an iPhone or iPad, turn on alerts in the Nebulis app's settings. The device then appears on this page by itself.

- **Buttons:** hold an alert on the iPhone or iPad. A clear night offers Open Planner and Not Tonight; telescope trouble offers Open Control and Mute Tonight. A mute lasts until 7:00 in the morning.
- **Time Sensitive:** turn on **Allow Time Sensitive alerts** in the app to let urgent problems, such as imaging stopped or a low battery, come through Sleep and other Focus modes. It is off to begin with.
- **Automatic imports** arrive as one summary, after 7:00 in the morning for a night. Webhooks still get each import. A manual or failed import is reported at once.
- **Dew warnings** come only while you are imaging with the dew heater not known to be on, or when you have something planned for later that night. Nebulis can tell when a Seestar or an ASIAIR is imaging; any other telescope needs a plan.

---

### Settings

**What it does:** Configures how Nebulis connects to your telescope, calculates sky positions, displays data, and manages users.

**When to use it:** During initial setup, and any time you need to update your connection details or preferences.

**Step-by-step:**

1. Click the **gear icon** in the top bar. Settings has these sections: **General**, **Library**, **Planner**, **Telescopes**, **Sky**, **Integrations**, **Sharing**, **Storage**, **Account**, **Alerts**, **Plugins**, **Updates**, **System Log**, **Advanced** and **About**. Telescopes, Integrations, Sharing, Alerts, Plugins, Updates, System Log, Advanced and the Users and Devices panes are for administrators.
2. Configure each section:

**Telescopes** (Settings → Telescopes)
- **Model:** Click **Add smart telescope** and pick your device: Seestar S30, S50, or their Pro versions; Dwarf II, Dwarf 3, or Dwarf Mini; ASIAIR; or **Other** for a generic SMB share on a NAS or another computer. This sets sensible defaults for everything below. **Find device** looks for Seestar, ASIAIR and Dwarf devices on your network and fills in the address for you.
- **Connection:** Choose **Wi-Fi** or **USB cable**. USB is faster and needs no network, but only works while the device's storage is plugged into the computer running Nebulis. Dwarf uses FTP when on Wi-Fi; Seestar, ASIAIR, and Other use SMB.
- **Hostname or IP:** The network address of the device (for example, `seestar.local` or `192.168.1.50`). For a Dwarf on its own Wi-Fi this is `192.168.88.1`; type it in yourself, it is shown as a placeholder hint but not filled in for you.
- **Share name:** *Seestar, ASIAIR, and Other.* The SMB share name on the device (default: `EMMC Images`); ASIAIR publishes the same share, read-only. For Other, enter the share name on its own, or `share/folder` to start inside a subfolder. Dwarf telescopes have no share name: they use FTP, and the right storage folder is detected for you.
- **Username / Password:** Network credentials (often blank for Seestar, `guest` for ASIAIR, and not needed for Dwarf, whose FTP server allows anonymous access).
- **Test connection:** Verifies the device answers before you save. For a Dwarf it also reports which storage layout was found, which is the quickest way to catch a wrong model selection.

You can configure both Wi-Fi and USB for the same telescope. Nebulis then uses whichever is available, preferring the cable when it is plugged in.

**Observing Sites** (Settings → Sky → Observing sites)
- **Name, latitude and longitude:** Add each place you observe from. These are required for the Planner and Forecast.
- **Minimum altitude:** Objects below this elevation (in degrees) are excluded from planner results. Increase this if you have obstructions on your horizon.
- **Light pollution (Bortle class):** Automatic looks the class up from satellite data when you save a new or moved site, which sends its coordinates to darkskysites.com. Choose a class yourself and Nebulis keeps it.
- **Imaging window:** Choose the darkness type (astronomical or nautical) and how early or late the window starts and ends. See [Dark and the imaging window](#dark-and-the-imaging-window).
- **Set visible sky:** Mark the parts of the sky your site can see. See [How to Configure Your Horizon Profile](#how-to-configure-your-horizon-profile).

**Sky → Catalog data**
- Download catalog packs, sky imagery, and descriptions for offline use.

**Library** (Settings → Library)
- **Display:** Choose whether object cards show catalog imagery or your own captures.
- **Gallery, Slideshow and Organization:** How the gallery looks, how the slideshow plays (**Ken Burns**, **Zoom out** or **Mix**), and how objects are named and grouped.
- **Analysis:** What Nebulis works out about your frames and pictures: **Solve new pictures automatically**, **Analyze frames after import**, the **Signal-to-noise goal**, and **Label asteroids and comets in pictures**.
- **Processing:** The programs that add to picture editing, **GraXpert** and **StarNet2**, and **Look up star colors online**. Administrators only.
- **Object pages:** Choose the **Combined** object page or the older **Classic** one.

**Per-telescope import options** (Settings → Telescopes → your device)
- **Auto-import:** Keep this device in the scheduled sync, or turn it off and import manually.
- **File types:** Choose which captures to import: JPG, FITS, sub-frames and videos. **Sync calibration frames** also copies a Seestar's darklibrary folder, a Dwarf's CALI_FRAME and an ASIAIR's Dark, Flat and Bias folders, which show on the Calibrations page.

**General** (Settings → General)
- **Appearance:** Pick a theme and a language. Theme, language and the navigation bar follow your account, so they carry over to another browser.
- **Navigation bar:** Choose which items show in the top bar and in what order. **Forecast**, **Calibrations**, **Sky map** and **Logbook** are hidden until you turn them on.

**Users** (Settings → Account → Users, admin only)
- Create new user accounts, reset passwords, or remove users.

**Devices** (Settings → Account → Devices, admin only)
- Connect the iPhone, iPad, Apple TV and Android apps with a QR code or a pairing code.

3. Click **Save changes** after changing a section.

---

## How-To Guides

---

### How to Import Images from Your Telescope

1. Make sure your telescope is powered on and connected to the same network as Nebulis, or its storage is plugged in over USB.
2. Go to **Settings → Telescopes** and confirm the connection fields are correct.
3. Click the **telescope icon** in the top bar and choose **Sync all** (or **Sync** next to one telescope).
4. Click **Open backup status** in the same panel to watch progress; import time depends on the number and size of files.
5. When complete, your new objects and sessions will appear in the Library.

To bring in files you already have, use **Library → Add → Upload Files**. Drag in a folder from your computer, or pick a folder that is already on the computer running Nebulis. You review every object, session and file before anything is committed.

---

### How to Add Notes to an Observation

1. Open the **Library** and click the object you observed.
2. On the **Nights** tab, click the night.
3. On the Observation Detail page, click **Add a note** under the date, or the note already there.
4. Fill in any of the fields: **Personal rating**, **Seeing**, **Bortle class**, **Location**, **Equipment** and free **Notes**.
5. Click **Save notes**.

To log what happened as the night went, use the night's **Logbook** tab instead.

To record a session with no telescope import, use **Library → Add → New Observation**. You can add your own images and notes, so you can log observations from any camera or telescope.

---

### How to Upload a Processed Image

1. Open the **Observation Detail** page for the relevant object and night.
2. Click **Add image**.
3. Drop the file or click to browse. Nebulis accepts JPG, PNG, TIFF, XISF, FITS, PSD and RAW files up to 2 GB. Only formats a browser can show are previewed; the rest are stored for download.
4. Add a **title** and optional **notes**, and the software you used.
5. Click **Upload Image**. The image appears with the night's processed pictures and may become the card image for the object.

---

### How to Stack Your Sub-Frames

Nebulis can combine an object's sub-frames into one picture, from one night or several. You need to be an administrator, and the sub-frames must be in your library. The Sun, the Moon and planets cannot be stacked this way.

1. Open the object and choose **Stack** from its **…** menu, or open one of its nights and click **Stack**. Once every frame of a night is decided, **Stack** is also on its **Sub-frames** tab.
2. Select the nights to use. Nebulis lists a stack for each telescope, filter, gain and mosaic panel, with its frames, total time, and the darks, flats and bias it found for them in your calibration library.
3. If some frames are not measured yet, choose **Measure**. A frame you rejected, or that was rejected for you, is never used. A frame that is not measured counts as kept.
4. Untick any stack you do not want, then click **Stack**. You can close the window or leave the page. Progress and **Cancel** stay under the object's banner. On a night's page they are under the tabs, inside the frame list on **Sub-frames**. If a stack could not be made, the same place says which nights and why, with **Stack again**, until you dismiss it or a day has passed.
5. When it is done the line goes away, and the finished stack appears under **FITS files** on the night's **All** tab, and on the object page with its other pictures, marked **Stacked by Nebulis**. It is the starting point, before any editing: **Processed** is for pictures you have worked on. On the object page the badge is an icon at the top left of the picture. Click the badge to see how it was made: the frames used, each frame left out and why, the calibration, and the star width.

**Good to know:**

- A stack needs at least 5 usable frames.
- Your original files are never changed.
- The result is a linear 32-bit FITS file, ready for PixInsight, Siril or another program. It looks dark until it is stretched; the picture shown in Nebulis is stretched for viewing only.
- **Outlier rejection** removes satellites, planes and hot pixels. **Auto** suits most nights. Try **Stronger** if a trail is still visible.
- Stacks run one at a time. On a small server or a NAS, a long night can take a while; the rest of Nebulis keeps working.
- A saved stack does not add to the object's integration time.

---

### How to Download Your Files

- **Sub-frames of a night:** open the night's **Sub-frames** tab. **Download all frames** saves every raw frame, and **Download to stack** saves only the frames you kept.
- **A night, ready for stacking:** administrators can choose **Export this night**. It builds a ZIP of the kept lights with the matching darks, flats and bias from your Calibration Library, laid out for PixInsight WBPP or Siril.
- **An object:** open its **More actions** menu and choose **Download** or **Export for stacking**.
- **A picture:** open it in the viewer and use the download button.

---

### Explore: finding something to photograph

Open **Explore** in the top bar. It has three tabs: **Discover**, **Wishlist** and **Catalogs**. The rest of this section is about Discover.

1. Type any name or catalog number in the search box (for example `Pelican`, `M42`, `NGC 7000`, `Caldwell 14`). Matches appear as you type. Click **+** to add one to your wishlist, or click the row to open it.
2. Under **Browse by kind**, click a tile (Galaxies, Emission nebulas, and so on) to see the best objects of that kind from your observing site. Use **Up tonight**, **Visible from here** or **Everything** to filter, and the sort buttons to reorder.
3. Select **Fits my scope** to keep only objects that fit one frame of your telescope. Each card also shows **Fits**, **Tight**, **Tiny** or **Mosaic** for your current field of view (set under Settings -> Telescopes or in the Framing tool).
4. Each card shows when the object can be seen: **Up tonight**, **Best Oct to Dec**, **Low from here** or **Never rises here**.
5. **Best tonight**, at the top of Discover, has a telescope picker. Pick one of your telescopes (and, for an ASIAIR or other rig, its optical configuration) and the row keeps targets that fit its frame, suit its filters under tonight's Moon, and stay above your site's minimum for at least two hours. Objects with integration goals left come first.
6. On a card, **Wishlist** saves it and **Plan tonight** puts a block in tonight's plan. Once it is planned the card shows the time and the button becomes **Add another**, which drops a second block into the next free slot. Open the object and choose **Plan a night** to pick from the next 30 nights.

Explore works without internet. The browse tiles are part of the app. Pictures of objects are saved on the server the first time they are shown and are never deleted, and running **Download catalog images** (Settings) while online saves the best-ranked objects in every category ahead of time.

**Planner, Explore and Wishlist work together.** Everywhere, "Best tonight" blends how well a target is placed with how rewarding it is to shoot. In the Planner, the same order is called **Best this night**, because you can plan other nights, and the **View** menu above the target list switches to **Most good hours** (longest time high in a dark sky), and the compass button opens Explore on the night you are planning, showing what is up then. On an Explore card, the crosshair button opens the Planner on that night with the object searched for. On a Wishlist card, hover to get the same Planner button and a compass button that opens the Explore tile the object belongs to.

Use the site picker at the top right to see Explore from another observing site. This only changes Explore, not your active site.

### How to Add a Target to the Wishlist

1. Click **Explore** in the navigation menu.
2. Find the object: search for it, or browse by kind.
3. Click **+** (or **Wishlist**) on the object's card.
4. The target now appears on the **Wishlist** tab of Explore, where you can set a priority and add notes.

---

### How to Search for a Specific Object

1. Go to the **Library**.
2. Type the object's name or catalog designation into the **search bar** (for example, "M42", "NGC 891" or "Orion Nebula").
3. Matching results appear as you type. Click a card to open the object.

To look up an object that is not in your library, use **Explore** and search there.

> Catalog designations from the Messier (M), NGC, IC, Caldwell (C) and Sharpless (Sh2) catalogs are all supported.

---

### How to Compare Images

- **Two pictures from one night:** on the Observation Detail page, click **Compare**, then select two pictures from **All** or **Processed**.
- **Across nights:** open the object's **More actions** menu and choose **Compare**.

---

### How to Favorite an Object

- From the **Library**: click the **heart icon** on the object's card, or the star on the object's page.
- From the **Slideshow**: click the **heart icon** on the current slide.
- To view all favorites, click **Favorites** in the Library toolbar.

---

### How to Configure Your Horizon Profile

If your observing site has obstructions (trees, a rooftop, hills), you can mark the parts of the sky you cannot see, so the Planner does not suggest objects that will be blocked.

1. Go to **Settings → Sky → Observing sites**.
2. Open your site and click **Set visible sky**.
3. Click or drag across the sky map to toggle the patches of sky you can see. The map has 36 compass wedges (10° each) and 8 altitude bands (10° each) from the horizon up to 80°; above 80° is treated as zenith and always visible.
4. Use **Mirror N to S** or **Mirror E to W** to copy one side onto the other.
5. Click **Save sky map**. The Planner will now exclude objects hidden by your local horizon.

---

### How to Download Catalog Images for Offline Use

Nebulis can download catalog images for all objects in advance, so they display instantly even without an internet connection.

1. Go to **Settings → Sky → Catalog data**, then find **Offline catalog data**.
2. Turn on the packs you want, or click **Download everything** for the entire catalog.
3. A background job downloads the catalog packs, sky images, and descriptions for your catalog and library.
4. Progress is shown in real time. You can cancel the job at any time, and it resumes where it left off.
5. Cached images are stored locally on the server.

---

## User Interface Overview

### Navigation Menu

The main navigation is the bar across the top, and contains the following links:

| Menu Item     | Purpose                                                     |
|---------------|-------------------------------------------------------------|
| Home          | Dashboard of widgets: tonight, your library, your telescope |
| Library       | Objects, Gallery and Albums                                 |
| Projects      | Nights of an object grouped into a picture you are making   |
| Observations  | Nights (calendar, list, map) and Retrospective              |
| Explore       | Discover, Wishlist and Catalogs                             |
| Forecast      | Tonight's sky score and the nights ahead (hidden by default) |
| Planner       | Tonight's schedule, target by target                        |
| Sky map       | Tonight's sky and your objects (hidden by default)          |
| Control       | Run a Seestar, or follow an ASIAIR or DWARF 3               |
| Calibrations  | Darks, flats and bias (hidden by default)                   |
| Logbook       | Every night's log entries (hidden by default)               |

**Settings** (the gear icon) and **Help** are in the top bar, not in the menu. **Control** appears once you have a Seestar, an ASIAIR or a DWARF 3. The **telescope icon** shows how many telescopes are online and starts a sync, and **Backup status** opens from there. The order and visibility of the menu items can be changed in **Settings → General → Navigation bar**.

### Key Screens

**Home**
- A board of widgets, edited with **Edit widgets** in the dashboard menu
- Ready-made boards: Tonight, Gallery; Telescope with a Seestar

**Library**
- Tabs: Objects, Gallery, Albums
- Search bar and a toolbar with Filters, Favorites, View and Add
- Clicking a card opens Object Detail

**Object Detail**
- Banner with figures and the Tonight panel
- Cards for projects, integration goals, the next good night and the facts
- Tabs: All, Sub-frames, Nights, Processing files (and Processed, Telescope, Videos when you have them)
- Share and More actions menus

**Observation Detail**
- Stacked image, figures and the night's conditions
- Tabs: All, Sub-frames, Processed, Videos, Telescope log, Logbook
- The next step, Share and the More actions menu

**Planner**
- Targets list and the Night schedule, with an altitude chart below
- View menu, Plan my night and Run

**Forecast**
- The 0 to 100 score ring, the night's ribbon and The nights ahead cards

### Important Controls

| Control                  | Location                       | What it does                                   |
|--------------------------|--------------------------------|------------------------------------------------|
| Heart icon               | Library cards, slideshow       | Toggle favorite on an object                   |
| Telescope icon           | Top bar                        | Show online telescopes, sync, open Backup status |
| Add observation / Add    | Object page, Library toolbar   | Log a night, upload files                      |
| Add image                | Observation Detail             | Attach your own processed image to a night     |
| Keep / Reject (K / X)    | Sub-frames, picture viewer     | Decide whether a frame goes into a stack       |
| + (plus)                 | Planner, Explore               | Put a target on tonight's schedule or wishlist |
| Telescope button         | Sky map                        | Show your telescope's frame on the sky         |
| Download everything      | Settings → Sky → Catalog data  | Download catalog imagery for offline use       |

### Themes

Nebulis has five display themes, under **Settings → General**:

- **Light**: bright interface for daytime use
- **Dark**: neutral dark gray, for indoor use
- **Dark (classic)**: the navy blue of earlier versions. If you used Dark before 2.4.0, you stay on this one
- **Space**: deep violet, for a dark room
- **Night**: red light, to preserve dark adaptation at the telescope

---

## Tips and Best Practices

- **Set your observer location first.** The Planner and Forecast are both location-dependent. Without accurate coordinates and timezone, altitude calculations and forecasts will be incorrect.

- **Use the Planner before every session.** The ranking accounts for the Moon, how long an object is up and when it peaks, not just whether it is up. Objects near their peak altitude produce sharper images.

- **Check the Forecast for more than clouds.** Its score weighs cloud cover, haze, upper wind, twilight and the Moon. Seeing is shown as a rough guess and does not change the score, but a clear night with poor seeing still produces bloated, unsharp stars.

- **Review quality grades before stacking.** Use a night's Sub-frames tab to find and discard bad frames before you stack or export. Even a few bad frames can degrade a final stack.

- **Upload your processed images.** Attaching a finished, processed image to each night makes your gallery much more rewarding, and the processed image can become the card picture for that object.

- **Keep your wishlist current.** Add objects on Explore as you think of them, with priority and notes, so they are easy to find when conditions line up.

- **Use the Night theme at the telescope.** The red-tinted interface is designed to protect your eyes' dark adaptation during observing sessions.

- **Run imports after each session, not before.** Import your new data after returning indoors; you will have the freshest data ready for review while your memory of the session is fresh.

- **Monitor storage regularly.** FITS sub-frame files can consume significant disk space. Use **Settings → Storage → Cleanup** to identify objects with large footprints and archive or delete data you no longer need.

- **Set a meaningful minimum altitude.** The default minimum altitude may include objects that are technically above the horizon but hidden behind obstructions. Raise the minimum or set a visible sky map to get accurate planner recommendations.

---

## Troubleshooting

### Telescope not found / Import fails to start

**Possible causes:**
- The device is powered off or not connected to the network.
- For a Dwarf, the computer running Nebulis is not joined to the telescope's Wi-Fi.
- The hostname or IP address in Settings is incorrect.
- Your computer and the device are on different network segments.

**Steps to resolve:**
1. Confirm the device is powered on and shows a network connection in its own app.
2. For a Dwarf on its own Wi-Fi, join the telescope's network first; try pinging its address (open a terminal and type `ping 192.168.88.1`). For a Seestar, try `ping seestar.local`.
3. If the hostname does not resolve, try the IP address instead. Check your router's device list to find the device's current IP.
4. For an ASIAIR, remember it has no FTP server: use its SMB share, or plug its USB drive into the server.
5. Go to **Settings → Telescopes** and update the address, then try importing again.
6. Open **Backup status** from the top bar. The Telescope Status indicator will show whether the device is reachable.

---

### No objects appear in the Library after import

**Possible causes:**
- The SMB share name is incorrect (Seestar, ASIAIR, or Other).
- The wrong Dwarf model is selected, so the app looked in the wrong storage folder.
- The device's directory structure differs from expected.
- The import completed with errors.

**Steps to resolve:**
1. Go to **Settings → Telescopes** and verify the **Share Name** field. The default for Seestar and ASIAIR devices is `EMMC Images`; for **Other**, enter the share name on its own. Dwarf telescopes have no share name.
2. For a Dwarf, press **Test Connection** and check the storage folder it reports. If it does not match your model, correct the model selection and save again.
3. Open **Backup status** from the top bar and check for any error messages in the import log.
4. If sessions exist on the device but are not appearing, contact support with the import log output.

---

### Forecast data is not loading

**Possible causes:**
- No internet connection on the server running Nebulis.
- No observing site is set.

**Steps to resolve:**
1. Go to **Settings → Sky → Observing sites** and confirm latitude, longitude, and timezone are filled in.
2. Verify the server has an active internet connection.
3. Reload the Forecast page. If the issue persists, the external forecast services (7Timer, Open-Meteo) may be temporarily unavailable. Try again in a few minutes.

---

### Planner shows no targets

**Possible causes:**
- No observing site is configured.
- Minimum altitude is set too high, filtering out all objects.
- The site's visible sky map is hiding too much of the sky.

**Steps to resolve:**
1. Go to **Settings → Sky → Observing sites** and confirm all fields are set.
2. Lower the **Minimum Altitude** value (try 10° as a starting point).
3. If you set a visible sky map, check that it is not hiding most directions.

---

### A FITS file looks blank or very dark

Raw and stacked FITS data is linear: it holds a narrow range of values, so another program shows it dark until it is stretched. This is normal.

**Steps to resolve:**
1. In Nebulis, the picture you see is stretched for viewing only. Your file is not changed.
2. To make a finished picture, open a stack with **Process**, use **Stretch**, and save a JPEG, a PNG or a 16-bit TIFF.
3. In PixInsight or Siril, apply a screen stretch (or an auto stretch) to the linear file.

---

### "Unauthorized" error / Cannot access the application

**Possible causes:**
- Your session has expired (tokens expire after 30 days).
- Your account was removed by an administrator.

**Steps to resolve:**
1. Click **Sign Out** and sign back in with your credentials.
2. If you no longer have credentials, contact your administrator to reset your password or create a new account.

---

### Quality scores are missing for some files

**Possible causes:**
- The files are standard JPG images, not FITS sub-frames.
- The night has not been measured yet.

**Resolution:** Scores are only made for FITS sub-frames. Open the night's **Sub-frames** tab to measure it, or turn on **Analyze frames after import** under **Settings → Library**. JPG images and stacked outputs do not get a score. This is expected behavior.

---

## FAQ

**Q: Do I need an internet connection to use Nebulis?**
A: Not for core features. Browsing your gallery, reviewing sessions, and managing notes all work offline. The Forecast, object descriptions, and online catalog images require an internet connection. Matching a picture's colors to the Gaia star catalog (**Process a picture**, Color) also asks ESA's Gaia archive for the stars in the picture's field. It sends the field's sky position and size, nothing else, and you can turn it off in **Settings -> Library -> Stacking and processing**. You can download catalog images in advance for offline use.

**Q: Can multiple people use Nebulis at the same time?**
A: Yes. The administrator can create accounts for multiple users. Each user has their own login, favorites and settings such as theme and language. All users share the same image library. Administrators have more controls: only they can stack, process and send commands to a telescope, and some Settings sections are theirs.

**Q: What file formats does Nebulis support?**
A: FITS (`.fit`, `.fits`) for raw sub-frames and science data, and JPG/PNG for processed and stacked images. MP4 videos play on the night's page. AVI and SER files are stored for download, because browsers cannot play them.

**Q: Which telescopes and rigs can Nebulis import from?**
A: Nebulis reads the folder layouts of the ZWO Seestar S30 and S50 (including the Pro models), the DWARFLAB Dwarf II, Dwarf 3, and Dwarf Mini, and the ZWO ASIAIR. For another telescope, share a folder over SMB in the layout described in Help under **Custom SMB sources**, or use **Linked folders** to read a folder where it is.

**Q: Where are my files stored?**
A: All imported files are stored on the computer running Nebulis, in its configured data directory. They are not uploaded to any cloud service unless you explicitly download and share them yourself.

**Q: What happens if I delete a file in Nebulis?**
A: Only the copy in your library is deleted. Nebulis copies files from the telescope and leaves the originals there. The exception is the Seestar: **Free up space** on the Control setup page deletes the sub-frame folders you pick, after asking twice, and **Free up telescope space while imaging** (off by default) can delete the oldest sub-frame folders already in your library when storage runs low during imaging.

**Q: How do I back up Nebulis, or move it to a new computer?**
A: Stop Nebulis and copy its data folder. [Back up, restore and upgrade](BACKUP.md) has the steps.

**Q: Can I access Nebulis from my phone?**
A: Yes. The web interface is responsive and works in mobile browsers, and there are iPhone and iPad, Apple TV and Android apps that connect to your server over the same network. Pair them under **Settings → Account → Devices**.

**Q: How do I move a session to a different object?**
A: Open the object that currently owns the session, open its **More actions** menu, and choose **Reclassify object**. Pick the correct catalog object and confirm. This is useful when a capture was matched to the wrong catalog entry.

**Q: Why do the image quality scores seem low even though my images look fine?**
A: A frame's score is measured against the rest of the same night (and the object's other nights with the same filter, exposure and telescope), not against a fixed standard. A night with few stars, an object that fills the frame, or low altitude can lower scores. Use them as a relative guide.

**Q: Can I run a manual observation without connecting a telescope?**
A: Yes. Use **Library → Add → New Observation** to create a session manually, upload your own images and add notes. This lets you log observations from any camera or telescope.

---

## Glossary

| Term             | Definition                                                                                          |
|------------------|-----------------------------------------------------------------------------------------------------|
| **Bortle Scale** | A numeric scale (1–9) measuring the darkness of the night sky. Lower is darker.                     |
| **DSS2**         | Digitized Sky Survey 2: a catalog of sky survey images used as reference images in Nebulis.    |
| **FITS**         | Flexible Image Transport System: the standard file format for scientific astronomical image data.  |
| **FWHM**         | Full Width at Half Maximum: a measure of star sharpness. Lower values indicate sharper stars.      |
| **HFR**          | Half-Flux Radius: a measure of star size in image data. Lower values indicate tighter, sharper stars. |
| **Integration time** | The total accumulated exposure time from all sub-frames combined in a session.                  |
| **Magnitude**    | A measure of an astronomical object's brightness. Lower numbers are brighter.                       |
| **mDNS**         | Multicast DNS: a protocol that allows devices to be found by name (e.g., `seestar.local`) on a local network without manual IP entry. |
| **Moon illumination** | The percentage of the moon's visible face that is lit. High illumination increases sky glow and reduces contrast. |
| **NGC**          | New General Catalogue: a major catalog of deep-sky objects (galaxies, nebulas, clusters).          |
| **RA / Dec**     | Right Ascension and Declination: the celestial coordinate system used to locate objects in the sky. |
| **Seeing**       | A measure of atmospheric steadiness. Poor seeing causes stars to twinkle and appear blurry.         |
| **SMB**          | Server Message Block: a network file-sharing protocol used by Seestar, ASIAIR, and many NAS devices to expose storage. |
| **FTP**          | File Transfer Protocol: the protocol Dwarf telescopes use to expose their storage over Wi-Fi. Dwarf models do not offer SMB. |
| **Station mode** | A Dwarf setting that joins the telescope to your home Wi-Fi instead of it broadcasting its own. In station mode the telescope's address comes from your router rather than being `192.168.88.1`. |
| **Sub-frame**    | A single, unprocessed exposure captured by the telescope. Multiple sub-frames are later combined (stacked). |
| **Transparency** | A measure of atmospheric clarity (absence of haze, dust, and humidity). High transparency improves contrast. |
| **Transit**      | The moment when an object crosses the meridian and reaches its highest point in the sky.            |
| **Wishlist**     | A personal list of targets you plan to image in a future observing session.                         |

---

## Support

### Getting Help

- **Problems and ideas:** [Open an issue on GitHub](https://github.com/nebulis-app/nebulis/issues/new/choose). Say which version you run, on what system, and which telescope you have.
- **Community:** The manufacturer communities for your device (ZWO Seestar and ASIAIR forums, DWARFLAB groups, Cloudy Nights, and Reddit) are excellent resources for questions about telescope operation and imaging techniques.

### Contacting Your Administrator

If you are using Nebulis on a shared server managed by someone else, they are your first point of contact for:
- Account creation and password resets
- Network configuration and telescope connectivity
- Storage and import settings

---

## Known limitations

- **Horizon map:** The sky map covers the horizon up to 80°; anything above 80° is treated as zenith and always visible.
- **Video:** AVI and SER files are stored for download. They do not play in the browser.
- **Offline catalog:** **Download everything** is roughly 1–2 GB and runs in the background. You can cancel it, and it resumes where it left off.
- **Stacking:** Each mosaic panel and each filter is stacked by itself. A mosaic made in the SeeStar app is not divided into panels, so all its frames go into one stack. Nebulis does not join panels or combine filters into one color picture. Stacking by the server is in the web app only.
