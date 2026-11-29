<p align="center">
  <img src="docs/readme/logo.png" width="84" alt="Nebulis logo">
</p>

<h1 align="center">Nebulis</h1>

<p align="center">
  <b>Every night under the stars, organized. Every night ahead, planned.</b><br>
  The free, self-hosted home for your smart telescope's pictures.<br>
  Built for ZWO Seestar, DWARFLAB DWARF and ZWO ASIAIR.
</p>

<p align="center">
  <a href="https://github.com/nebulis-app/nebulis/tags"><img src="https://img.shields.io/github/v/tag/nebulis-app/nebulis?filter=%21*-beta&label=version&color=f59e0b" alt="Latest version"></a>
  <a href="https://github.com/nebulis-app/nebulis/pkgs/container/nebulis"><img src="https://img.shields.io/badge/docker-ghcr.io-2496ed?logo=docker&logoColor=white" alt="Docker image"></a>
  <img src="https://img.shields.io/badge/server-Docker%20%C2%B7%20macOS%20%C2%B7%20Windows-334155" alt="Server platforms">
  <img src="https://img.shields.io/badge/apps-iPhone%20%C2%B7%20iPad%20%C2%B7%20Apple%20TV%20%C2%B7%20Android-334155" alt="Apps">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-334155" alt="License AGPL-3.0"></a>
</p>

<p align="center">
  <a href="#-get-started-in-two-minutes"><b>Install</b></a> ·
  <a href="#-apps-for-iphone-ipad-apple-tv-and-android"><b>Apps</b></a> ·
  <a href="#-everything-it-does"><b>All features</b></a> ·
  <a href="https://nebulis.app"><b>nebulis.app</b></a>
</p>

<p align="center">
  <img src="docs/readme/hero.webp" width="100%" alt="The Nebulis library in a browser, with the iPhone app showing the Orion Nebula and a plate-solved picture">
</p>

Your smart telescope takes great pictures, then buries them in a share full of folders named
`Stacked_179_NGC 891_30.0s`. Nebulis copies them off the telescope on its own, sorts every
picture by object and night, shows what you have captured so far, and tells you what to point at next.

It runs on your own Mac, PC or home server. **No account, no cloud, no subscription, no ads.**
Your pictures never leave your network.

- 🔭 **Syncs by itself.** Seestar, DWARF and ASIAIR over Wi-Fi or USB, on a schedule you choose.
- 🗂️ **One page per object.** All nights, sub-frames, stacks and processed pictures together, with total integration time.
- 🌙 **Plans the night.** Ranks targets for your location, Moon and weather, then builds a schedule.
- 📱 **Goes everywhere.** Any browser on your network, plus native apps for iPhone, iPad, Apple TV and Android.

---

## 🚀 Get started in two minutes

Pick how you want to run the server. All three are the same app with the same features.

| | Install | Best for |
| --- | --- | --- |
| 🐳 **Docker** | `docker compose up -d` (below) | A NAS, Unraid or a home server. amd64 and arm64 |
| 🍎 **macOS** | [Download the installer](https://nebulis.app/install/) | A Mac that stays on. Runs from the menu bar |
| 🪟 **Windows** | [Download the installer](https://nebulis.app/install/) | A PC that stays on. Runs as a service |

### Docker Compose

```yaml
services:
  nebulis:
    image: ghcr.io/nebulis-app/nebulis:latest
    container_name: nebulis
    restart: unless-stopped
    ports:
      - "8080:8080"         # web app and API
      - "47890:47890/udp"   # lets the phone apps find the server (optional)
    volumes:
      - nebulis-data:/app/data
      # Optional: let Nebulis see a DWARF plugged in by USB.
      # Linux: /media:/media:ro  ·  macOS: /Volumes:/media:ro
    environment:
      - ADVERTISED_HOST=192.168.1.50   # your server's LAN IP, for the phone apps

volumes:
  nebulis-data:
```

```bash
docker compose up -d
```

Then open **http://localhost:8080**, or `http://<server-ip>:8080` from another computer.

### First run

A short setup opens the first time:

1. **Create the admin account.** Pick a username and password.
2. **Connect your telescope.** Choose its model, then enter its IP address or plug in its USB drive.
3. **Choose automatic import.** How often to check the telescope, and what to copy: stacked pictures, FITS files, sub-frames.
4. **Review and finish.** A guided tour then shows you around.

Add more telescopes later in **Settings → Telescopes**, where **Find device** can look for them on your
network. Connect the phone apps by scanning the QR code in **Settings → Devices**.

### Updating

```bash
docker compose pull && docker compose up -d
```

Your library, settings and logins live in `/app/data` and survive every update. Nebulis saves a
copy of its database just before it upgrades, so you can [roll back](docs/DOWNGRADE.md) if you need to.
The macOS and Windows apps tell you when an update is ready.

---

## ✨ What it looks like

### A library that sorts itself

Every capture lands under the right object, named from Messier, NGC, IC, Caldwell, Sharpless and more,
with a reference picture, type, constellation and observation count. Filter by type, telescope or
processing status, mark favorites, or switch to a Mosaic that gives the most-imaged objects the biggest tiles.

<p align="center"><img src="docs/readme/library.webp" width="100%" alt="Library page, sorted by most-imaged object"></p>

### One page for everything you shot of an object

Nights, integration time, frames and processed pictures in one banner. Your own stacks up top,
a timeline of nights down the side, and a **Tonight** panel with the altitude curve, the Moon, and
the filter to use. Set an integration goal per filter and watch the bar fill.

<p align="center"><img src="docs/readme/object.webp" width="100%" alt="Object page for the Andromeda Galaxy with processed stacks, nights and tonight's altitude"></p>

### A planner that builds your night

**Plan my night** picks targets that suit your site, the Moon, the forecast and your filters, then lays
them out back to back across the dark hours. Drag to adjust, see each target's altitude below, and
check the next morning how much you captured against the plan.

<p align="center"><img src="docs/readme/planner.webp" width="100%" alt="Planner with a four-target schedule, plan versus captured time and altitude curves"></p>

### Know if tonight is worth it

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/readme/forecast.webp" alt="Sky forecast with night score, Moon and hourly imaging window">
      <p><b>Sky forecast.</b> One score for the night from clouds, seeing, the Moon and humidity,
      an hour-by-hour imaging window with dew risk, and a two-week outlook.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/readme/observations.webp" alt="Observations calendar with every night's targets">
      <p><b>Observations calendar.</b> Every night you imaged, next to what you planned.
      Switch to a list or a map of where you shot.</p>
    </td>
  </tr>
</table>

### Find your next target, and finish a catalog

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/readme/explore.webp" alt="Explore page with the best targets tonight and categories">
      <p><b>Explore.</b> The best targets up tonight from your site, then galaxies, nebulae, clusters and
      showpieces to browse. One click adds a target to tonight's plan or your wishlist.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/readme/catalog-wall.webp" alt="My Messier Catalog wall made from your own pictures">
      <p><b>My Catalog.</b> Messier, Caldwell, Herschel 400, Sharpless, RASC Finest NGC, Abell and
      Berkeley, each with a progress board and a wall of your own pictures you can save as a poster.</p>
    </td>
  </tr>
</table>

### Control your Seestar from the browser <sup>beta</sup>

Pick a target and press **Image**: the telescope slews, plate solves, focuses and starts stacking,
with a live picture of each step. Send tonight's plan to the telescope and go to bed. Auto refocus,
an automatic dew heater, battery and storage gauges, and alerts keep running with the page closed.

<p align="center"><img src="docs/readme/control.webp" width="100%" alt="Control page for a Seestar S50 Pro with weather, tonight's targets and exposure settings"></p>

---

## 📱 Apps for iPhone, iPad, Apple TV and Android

Native apps that connect to your Nebulis server. On **iPhone and iPad** they also work on their own,
in **standalone mode**: connect straight to your Seestar, DWARF or ASIAIR with nothing else to install.
On **Apple TV**, your library becomes a slideshow for the living room.

<p align="center"><img src="docs/readme/phones.webp" width="100%" alt="Four iPhone screens: Library, Orion Nebula object page, Annotate and My Messier catalog"></p>

<p align="center">
  <a href="https://apps.apple.com/us/app/nebulis/id6769902885"><b>App Store</b></a> ·
  <a href="https://play.google.com/store/apps/details?id=com.nebulis.app"><b>Google Play</b></a>
</p>

The server and web app are completely free. The store apps are a small one-time purchase that
covers store and development costs. Everything the apps do also works free in the browser.

---

## 🧭 Everything it does

<details open>
<summary><b>Import and sync</b></summary>

- Automatic sync from the telescope over Wi-Fi (SMB or FTP) or USB, every 5 minutes to every 6 hours, or by hand
- **Find device** discovers Seestar, DWARF and ASIAIR on your network
- Stacked pictures, FITS, TIFF, sub-frames, mosaics, DWARF restacks, star trails, timelapses and videos
- Drag and drop files or folders from your computer
- **Linked folders:** index a folder where it already is, without copying it
- The Seestar dark library and DWARF calibration folders, copied on every sync
- **Sync after imaging:** copy a target to your library as soon as the telescope finishes it

</details>

<details>
<summary><b>Library and pictures</b></summary>

- Objects named and enriched from one checked catalog, with common names, aliases and descriptions
- Grid or Mosaic layouts, filters by type, telescope and processing status, favorites
- Gallery of every picture, with a full-screen slideshow
- Image viewer with zoom, rotate, FITS header details and **Annotate**: plate-solved rings and names on your own pictures
- Image editor: crop, rotate, adjust, add marks. Every save keeps the earlier versions
- Processed pictures shown first, and any picture or stacked FITS can be marked as processed
- Integration time per filter and per night, with goals and suggested hours
- Compare pictures of one object side by side

</details>

<details>
<summary><b>Sub-frames and processing</b></summary>

- Frame quality on every raw frame: clouds, star trails, soft focus, satellite and plane trails
- One review list to keep, reject or delete frames in bulk
- **Export for stacking:** a ZIP of the kept lights from the nights you pick
- Calibration library: darks, flats, bias and flat-darks grouped by exposure, gain, binning and temperature
- **PixInsight connector** to open your library from PixInsight
- Archive your Siril or PixInsight project (up to 20 GB) on the object page

</details>

<details>
<summary><b>Planning and sky</b></summary>

- **Plan my night:** a full schedule from your site, the Moon, the forecast and your filters, with narrowband awareness
- **Optimize plan** to pack the night's blocks into the best hours
- Plan versus actual: how much you captured against each block
- Multiple observing sites, each with its own visible-sky horizon and imaging window
- Framing and mosaic preview for your telescope's sensor
- Sky forecast: night score, hourly window, seeing, dew risk, Bortle class and a 15-night outlook
- Moon warnings on every object, with the hours it gets too close
- Explore, the Wishlist and seven observing catalogs with progress boards

</details>

<details>
<summary><b>Telescope control (Seestar, beta)</b></summary>

- Go to a target, center it, focus and stack from the browser, with a live picture
- Run tonight's plan on the telescope, with the light-pollution filter switched per target
- Auto refocus, automatic dew heater, battery and storage gauges, and a pre-flight check for clouds, dew and setting targets
- A history of every night the telescope imaged

</details>

<details>
<summary><b>Your data, safe</b></summary>

- Everything stays on your hardware. No account and no cloud service
- Automatic backups, plus an **external archive** on a USB disk or network share
- **Library Health** finds missing files and duplicate copies, and a Trash lets you restore deleted objects
- A database snapshot before every upgrade
- Keep the library on its own disk with `LIBRARY_DIR`

</details>

<details>
<summary><b>People, devices and integrations</b></summary>

- Multiple users with admin, viewer and guest roles, and a system log of who changed what
- Single sign-on (OIDC) with Authentik, Authelia, Keycloak, Pocket ID, Google and others
- Pair phones and Apple TV with a QR code or a short code
- API keys for scripts and PixInsight
- Alerts to ntfy, Discord, Slack or any webhook (Home Assistant, n8n)
- Light, dark and red **night mode** that keeps your eyes dark-adapted
- English, German, French and Spanish

</details>

---

## 🔭 Supported telescopes

| Brand | Models | Connection |
| --- | --- | --- |
| **ZWO Seestar** | S50, S50 Pro, S30, S30 Pro | Wi-Fi (SMB), USB. Control from the browser (beta) |
| **DWARFLAB** | DWARF 3, DWARF II, DWARF mini | Wi-Fi (FTP), USB |
| **ZWO ASIAIR** | All models (beta) | Network share, USB stick |
| **Anything else** | Any device or computer with an SMB share | Pick **Other** and enter the share |

---

## ⚙️ Configuration

<details>
<summary><b>Environment variables</b></summary>

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `8080` | Port the server listens on inside the container. If you change it, change the container side of the port mapping too |
| `ADVERTISED_HOST` | auto | LAN IP the phone apps are told to connect to. Set it in Docker, where the container can't see your network's address |
| `LIBRARY_DIR` | `/app/data/library` | Keep the picture library on another disk. Must be a path you mount into the container |
| `LOG_LEVEL` | `info` | `trace`, `debug`, `info`, `warn` or `error` |
| `TRUST_PROXY` | off | Set to `1` behind a reverse proxy, so sign-in limits see the real client address |
| `NEBULIS_COOKIE_SECURE` | off | Set to `1` when you serve Nebulis over HTTPS |
| `JWT_SECRET` | auto-saved | Sign-in secret. Created on first start and saved in `/app/data` |
| `DATA_KEY` | auto-saved | Encrypts saved telescope passwords. Created on first start and saved in `/app/data`. Keep it: a new key makes saved passwords unreadable |

</details>

<details>
<summary><b>Ports and volumes</b></summary>

| Port or path | What it's for |
| --- | --- |
| `8080/tcp` | Web app and API, over HTTP. Put a reverse proxy in front for HTTPS |
| `47890/udp` | LAN discovery, so the phone apps find the server on their own |
| `/app/data` | Database, settings, secrets, thumbnails and, by default, the library. **Keep it on a persistent volume** |
| `/media` (read-only) | Optional. Where a DWARF's USB drive appears, so Nebulis can find it |

More detail, including running without root, Unraid and a separate library disk, is in
[docker/README.md](docker/README.md).

</details>

<details>
<summary><b>Forgot the admin password?</b></summary>

```bash
docker compose exec nebulis npx tsx server/index.ts --reset-password <username>
```

It prints a new password. The macOS and Windows commands are in [docs/ACCOUNT_RECOVERY.md](docs/ACCOUNT_RECOVERY.md).

</details>

---

## 📚 Documentation

- [User guide](docs/USER_GUIDE.md): every page, step by step. The app also has a built-in **Help** page and guided tour
- [Multiple telescopes](docs/multi-telescope.md)
- [PixInsight connector](docs/PIXINSIGHT.md)
- [Account recovery](docs/ACCOUNT_RECOVERY.md) and [downgrading](docs/DOWNGRADE.md)
- [Changelog](CHANGELOG.md)

## 💛 Support and thanks

Found a bug or have an idea? [Open an issue](https://github.com/nebulis-app/nebulis/issues).
Thanks to everyone who has contributed code and testing, including
[@jjmartres](https://github.com/jjmartres) and [@tomansi](https://github.com/tomansi).
Image and data credits are in [CREDITS.md](CREDITS.md).

If Nebulis has earned a place in your setup, you can [buy me a coffee](https://buymeacoffee.com/brent873). ☕

## License

[GNU Affero General Public License v3.0](LICENSE)
