<p align="center">
  <img src="docs/readme/logo.png" width="84" alt="Nebulis logo">
</p>

<h1 align="center">Nebulis</h1>

<p align="center">
  A self-hosted library and planner for smart telescopes.<br>
  Works with ZWO Seestar, DWARFLAB DWARF and ZWO ASIAIR.
</p>

<p align="center">
  <a href="https://github.com/nebulis-app/nebulis/tags"><img src="https://img.shields.io/github/v/tag/nebulis-app/nebulis?filter=%21*-beta&label=version&color=f59e0b" alt="Latest version"></a>
  <a href="https://github.com/nebulis-app/nebulis/pkgs/container/nebulis"><img src="https://img.shields.io/badge/docker-ghcr.io-2496ed?logo=docker&logoColor=white" alt="Docker image"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-334155" alt="License AGPL-3.0"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#phone-and-tv-apps">Apps</a> ·
  <a href="#features">Features</a> ·
  <a href="https://nebulis.app">nebulis.app</a>
</p>

<p align="center">
  <img src="docs/readme/hero.webp" width="100%" alt="The Nebulis library in a browser, with the iPhone app showing the Orion Nebula and a plate-solved picture">
</p>

Smart telescopes take good pictures and then leave them in folders with names like
`Stacked_179_NGC 891_30.0s`. Nebulis copies them off the telescope, sorts them by object and night,
and keeps track of what you have captured. It also helps you decide what to shoot next.

It runs on a Mac, a Windows PC or anything that runs Docker, and you use it from a web browser.
It's free, and your pictures stay on your own hardware.

## Install

| Platform | How | Notes |
| --- | --- | --- |
| Docker | Compose file below | NAS, Unraid or home server. amd64 and arm64 |
| macOS | [Download the installer](https://nebulis.app/install/) | Runs from the menu bar |
| Windows | [Download the installer](https://nebulis.app/install/) | Runs as a service |

### Docker Compose

```yaml
services:
  nebulis:
    image: ghcr.io/nebulis-app/nebulis:latest
    container_name: nebulis
    restart: unless-stopped
    ports:
      - "8080:8080"         # web app and API
      - "47890:47890/udp"   # optional, lets the iPhone, iPad and Apple TV apps find the server
    volumes:
      - nebulis-data:/app/data
      # Optional: let Nebulis see a DWARF plugged in by USB.
      # Linux: /media:/media:ro  ·  macOS: /Volumes:/media:ro
      # Optional: a folder of images you want to link.
      # - /path/to/your/images:/images:ro

volumes:
  nebulis-data:
```

```bash
docker compose up -d
```

Then open http://localhost:8080, or `http://<server-ip>:8080` from another computer.

### First run

A short setup walks you through it:

1. Create the admin account.
2. Choose where to keep your pictures.
3. Set your location, which the forecast and the planner need.
4. Connect your telescope. Pick the model, then let Nebulis look for it, enter its IP address or plug in its USB drive.
5. Choose how often to import and what to copy: stacked pictures, FITS files, sub-frames.
6. Check the summary and finish. Nebulis opens on Home.

You can add more telescopes later in **Settings -> Telescopes**, where **Find device** looks for them on
your network. To connect a phone app, scan the QR code in **Settings -> Account -> Devices**.

### Updating

```bash
docker compose pull && docker compose up -d
```

Your library, settings and logins are in `/app/data` and carry over. Nebulis copies its database before
an upgrade, so you can [roll back](docs/DOWNGRADE.md) if you need to. The macOS and Windows versions
tell you when there's an update.

To make a full copy, or to move to another computer, see [Back up, restore and upgrade](docs/BACKUP.md).

## Screenshots

### Library

Pictures are filed under the right object using the Messier, NGC, IC, Caldwell and Sharpless catalogs.
You can filter by type, telescope or processing status, mark favorites, or switch to a mosaic view where
the objects you've imaged most get the biggest tiles.

<p align="center"><img src="docs/readme/library.webp" width="100%" alt="Library page with a card and picture for each object"></p>

### Object page

Everything you've shot of one object: your processed pictures, each night, and the total integration
time. You can set an integration goal per filter, and see where the object and the Moon will be tonight.

<p align="center"><img src="docs/readme/object.webp" width="100%" alt="Object page for the Andromeda Galaxy with processed stacks, nights and tonight's altitude"></p>

### Planner

**Plan my night** picks targets based on your site, the Moon, the forecast and your filters, and puts
them in order across the dark hours. Drag things around if you want something different. The next day
you can compare what you captured with what you planned.

<p align="center"><img src="docs/readme/planner.webp" width="100%" alt="Planner with a four-target schedule, plan versus captured time and altitude curves"></p>

### Forecast and observations

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/readme/forecast.webp" alt="Sky forecast with night score, Moon and hourly imaging window">
      <p>A score for tonight based on clouds, haze, upper wind,
      moonlight and twilight, with an hourly view, dew
      risk and a two-week outlook.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/readme/observations.webp" alt="Observations calendar with every night's targets">
      <p>A calendar of every night you imaged. You can also view it as a list or a map.</p>
    </td>
  </tr>
</table>

### Explore and catalogs

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/readme/explore.webp" alt="Explore page with the best targets tonight and categories">
      <p>Explore shows the best targets up tonight. Add one to your plan or wishlist from its card.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/readme/catalog-wall.webp" alt="My Messier Catalog wall made from your own pictures">
      <p>Track your progress through Messier, Caldwell, Herschel 400 and other catalogs, and save a
      poster made from your own pictures.</p>
    </td>
  </tr>
</table>

### Seestar control

Pick a target and press **Image**. The telescope slews, plate solves, focuses and starts stacking while
you watch. You can also send it tonight's plan. Auto refocus and an automatic dew heater are optional.
Newer Seestar firmware needs a key from ZWO's Seestar app, and the Control page shows you how to import it.

<p align="center"><img src="docs/readme/control.webp" width="100%" alt="Control page for a Seestar S50 stacking the Orion Nebula, with the live picture, weather and the height of the target tonight"></p>

## Phone and TV apps

There are apps for iPhone, iPad, Apple TV and Android that connect to your Nebulis server. The iPhone,
iPad and Android apps can also connect straight to a telescope, with no server.
On Apple TV your library plays as a slideshow.

<p align="center"><img src="docs/readme/phones.webp" width="100%" alt="Four iPhone screens: Library, Orion Nebula object page, Annotate and My Messier catalog"></p>

<p align="center">
  <a href="https://apps.apple.com/us/app/nebulis/id6769902885">App Store</a> ·
  <a href="https://play.google.com/store/apps/details?id=com.nebulis.app">Google Play</a>
</p>

The server and web app are free, and the web app also works in a browser on your phone. The store apps are
a small one-time purchase that helps cover store and development costs.

## Features

**Import and sync**

- Automatic sync over Wi-Fi (SMB or FTP) or USB, from every 5 minutes to every 6 hours, or by hand
- Finds Seestar, DWARF and ASIAIR devices on your network
- Stacked pictures, FITS, TIFF, sub-frames, mosaics, DWARF restacks, star trails, timelapses and videos
- Drag and drop files or folders from your computer
- Linked folders, which index a folder where it is without copying it
- Copies the Seestar dark library and DWARF calibration folders
- Can copy a target as soon as the telescope finishes it

**Library and pictures**

- Common names, aliases and descriptions for catalog objects
- Grid and mosaic layouts, filters and favorites
- A gallery of every picture, with a full-screen slideshow
- Image viewer with zoom, rotate, FITS headers and plate-solved labels on your own pictures
- Image editor with crop, rotate, adjustments and marks. Earlier versions are kept
- Processed pictures shown first
- Integration time per filter and per night, with goals
- Side-by-side comparison
- Home page with widgets for tonight, your library and your telescope
- Albums, by hand or from rules, that you can share as a link from your own server
- Printable pages and books, with a cover, contents and index
- Retrospective, a look back on a year or any dates you pick
- Search from any page with ⌘K, or Ctrl+K on Windows and Linux

**Sub-frames and processing**

- Checks each raw frame for clouds, star trails, soft focus, and satellite or plane trails
- Keep, reject or delete frames in bulk
- Projects that group the nights of an object into one picture
- Stack the good frames in Nebulis, with darks, flats and bias
- Process a stack into a finished JPEG, PNG or TIFF: background, color, sharpening, noise and stretch
- Or export the good frames as a ZIP for PixInsight or Siril
- Calibration library for darks, flats, bias and flat-darks
- PixInsight connector
- Store a Siril or PixInsight project (up to 20 GB) with the object

**Planning**

- Automatic night plans, with an option to reorder them into the best hours
- Multiple observing sites, each with its own horizon and imaging window
- Framing and mosaic preview for your telescope's sensor
- Night score, seeing, dew risk, Bortle class and a 15-night outlook
- Warnings when the Moon gets too close to a target
- Wishlist and twelve observing catalogs
- Send a plan to a DWARF 3, which shoots it on its own

**Seestar control**

- Go to a target, center, focus and stack from the browser, with a live picture
- Run tonight's plan on the telescope, with the light pollution filter set per target
- Battery and storage gauges, and a check for clouds, dew and setting targets before you start
- A history of each night the telescope imaged

**Backups and safety**

- Automatic backups, and an external archive on a USB disk or network share
- Library Health finds missing, damaged and duplicate files, and folders no object uses
- Deleted objects go to a Trash you can restore from
- The library can live on its own disk

**Users and integrations**

- Multiple users, as administrator or viewer, and a system log
- Single sign-on (OIDC) with Authentik, Authelia, Keycloak, Pocket ID, Google and others
- Pair phones and Apple TV with a QR code or a short code
- API keys for scripts and PixInsight
- Alerts to an iPhone or iPad, ntfy, Discord, Slack or any webhook
- Plugins, which read Nebulis with a key of their own
- Five themes: Light, Dark, Dark (classic), Space and a red Night theme
- English, German, French, Spanish, Italian, Dutch, Polish and Brazilian Portuguese

## Supported telescopes

| Brand | Models | Connection |
| --- | --- | --- |
| ZWO Seestar | S50, S50 Pro, S30, S30 Pro | Wi-Fi (SMB) or USB. Browser control |
| DWARFLAB | DWARF 3, DWARF II, DWARF mini | Wi-Fi (FTP) or USB |
| ZWO ASIAIR | All models | Network share or USB stick |
| Other | Anything with an SMB share | Pick **Other** and enter the share |

## Configuration

### Environment variables

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `8080` | Port the server listens on inside the container. If you change it, change the container side of the port mapping too |
| `ADVERTISED_HOST` | auto | Optional. Names a specific LAN IP or hostname for the apps to connect to. Without it, they use the address the server answers from |
| `LIBRARY_DIR` | `/app/data/library` | Keep the picture library on another disk. Must be a path you mount into the container |
| `LOG_LEVEL` | `info` | `trace`, `debug`, `info`, `warn` or `error` |
| `TRUST_PROXY` | off | Set to `1` behind a reverse proxy, so sign-in limits see the real client address |
| `NEBULIS_COOKIE_SECURE` | off | Set to `1` when you serve Nebulis over HTTPS |
| `JWT_SECRET` | auto-saved | Sign-in secret. Created on first start and saved in `/app/data` |
| `DATA_KEY` | auto-saved | Encrypts saved telescope passwords. Created on first start and saved in `/app/data`. Keep it: a new key makes saved passwords unreadable |

### Ports and volumes

| Port or path | What it's for |
| --- | --- |
| `8080/tcp` | Web app and API, over HTTP. Put a reverse proxy in front for HTTPS |
| `47890/udp` | LAN discovery, so the iPhone, iPad and Apple TV apps can find the server. On Android, scan the QR code or type the address |
| `/app/data` | Database, settings, secrets, thumbnails and, by default, the library. Keep it on a persistent volume |
| `/media` (read-only) | Optional. Where a DWARF's USB drive appears |

Running without root, Unraid and a separate library disk are covered in
[docker/README.md](docker/README.md).

### Forgot the admin password?

```bash
docker compose exec nebulis node server/index.js --reset-password <username>
```

It prints a new password. The macOS and Windows commands are in [docs/ACCOUNT_RECOVERY.md](docs/ACCOUNT_RECOVERY.md).

## Documentation

- [User guide](docs/USER_GUIDE.md). The app also has a built-in Help page
- [Back up, restore and upgrade](docs/BACKUP.md)
- [PixInsight connector](docs/PIXINSIGHT.md)
- [Account recovery](docs/ACCOUNT_RECOVERY.md) and [downgrading](docs/DOWNGRADE.md)
- [Changelog](CHANGELOG.md)

## Support and thanks

Found a bug or have an idea? [Open an issue](https://github.com/nebulis-app/nebulis/issues/new/choose).
Want to send code or a translation? Read [CONTRIBUTING.md](CONTRIBUTING.md) first.
Thanks to everyone who has helped with code and testing, including
[@jjmartres](https://github.com/jjmartres) and [@tomansi](https://github.com/tomansi).
Image and data credits are in [CREDITS.md](CREDITS.md).

If you get some use out of Nebulis, you can [buy me a coffee](https://buymeacoffee.com/brent873).

## License

[GNU Affero General Public License v3.0](LICENSE)
