# Nebulis

Self-hosted astrophotography planning & telescope control server. Runs the
Nebulis web app (single-page UI + REST API) from one container: plan deep-sky
targets, browse the sky map, manage observation notes, and connect to telescopes
(Dwarf, Seestar, and RTSP/SMB sources) on your local network.

- **Image:** `ghcr.io/nebulis-app/nebulis`
- **Architectures:** `linux/amd64`, `linux/arm64`
- **Source and docs:** [github.com/nebulis-app/nebulis](https://github.com/nebulis-app/nebulis)

## Supported tags

| Tag       | Description                                         |
| --------- | --------------------------------------------------- |
| `latest`  | Newest stable release                               |
| `X.Y.Z`   | Specific immutable release (e.g. `1.3.1`)           |
| `X.Y.Z-beta` | Pre-release builds (no `latest` pointer)         |

---

## Quick start

```bash
docker run -d \
  --name nebulis \
  -p 8080:8080 \
  -p 47890:47890/udp \
  -v nebulis-data:/app/data \
  ghcr.io/nebulis-app/nebulis:latest
```

Open **<http://localhost:8080>** and create the first admin account.

### Docker Compose

```yaml
services:
  nebulis:
    image: ghcr.io/nebulis-app/nebulis:latest
    container_name: nebulis
    restart: unless-stopped
    ports:
      - "8080:8080"        # web app and API (change left 8080 to any free host port)
      - "47890:47890/udp"  # LAN discovery
    volumes:
      - nebulis-data:/app/data
      # Optional: expose plugged-in Dwarf USB drives to the container.
      # macOS host: add /Volumes under Docker Desktop → Settings → Resources →
      # File Sharing first. Linux host: use /media or /mnt instead of /Volumes.
      - /Volumes:/media:ro
      # Optional: keep imported images on a separate disk (see below).
      # - /mnt/user/astrophotos:/library
    environment:
      - PORT=8080
      - NODE_ENV=production
      # - ADVERTISED_HOST=192.168.1.50   # see "LAN discovery" below
      # - LIBRARY_DIR=/library           # see "Storing images on a separate disk" below

volumes:
  nebulis-data:
```

```bash
docker compose up -d
```

---

## Ports

| Port        | Proto | Purpose                                             |
| ----------- | ----- | --------------------------------------------------- |
| `8080`      | TCP   | HTTP. Serves the web app and the REST API. Map to any host port you like. |
| `47890`     | UDP   | LAN auto-discovery (so clients find the server)     |

Shared album pages are on the same port, under `/s/`. To share outside your network,
give sharing its own name (for example `share.yourdomain.com`), point a tunnel or
reverse proxy at Nebulis, and enter it as **Public address** in **Settings -> Sharing**.
Requests to that name then see share pages and nothing else. The proxy must pass the
original `Host` header (nginx: `proxy_set_header Host $host;`). Do not forward a router
port straight to Nebulis, which would expose the whole app by IP address.

The image serves **HTTP only**; terminate TLS at a reverse proxy if you need
HTTPS.

## Volumes

| Path         | Purpose                                                          |
| ------------ | --------------------------------------------------------------- |
| `/app/data`  | SQLite database, settings, observation notes, and auto-generated `.jwt-secret` / `.data-key`. **Persist this** to keep your data and logins across restarts/upgrades. |
| `/media` (ro)| Optional. Bind-mount the host volume where USB telescope drives appear so Dwarf detection can find them. |

> Keep `/app/data` on a named volume or host bind-mount. If you delete it, the
> auto-generated encryption key and JWT secret are lost: stored telescope
> credentials can no longer be decrypted and all users are logged out.

### Running without root

The image starts as root only long enough to pick a user. It then runs the server as
the user that owns `/app/data`, and it never changes the ownership of any file.

| Your `/app/data` | The server runs as |
| --- | --- |
| A new named volume | `node` (uid 1000), the owner the image gives a fresh volume |
| A host folder you bind-mount | Whoever owns that folder (for example uid 99 on Unraid) |
| A volume created by an older image (owned by root) | root, as before. The log says so. |

If `LIBRARY_DIR` points at a folder that user cannot write to, the server also stays
root, with a warning in the log, so imports keep working.

To move an existing install to an unprivileged user, stop the container, give the data
volume to uid 1000, and start it again:

```bash
docker run --rm -v nebulis-data:/data alpine chown -R 1000:1000 /data
```

Use your volume's real name, and make sure your library folder is writable by the same
uid. You can also set `user:` in your compose file to choose the uid yourself.

### Storing images on a separate disk

The image library can live on its own disk, apart from the database and settings.
Two ways:

**Option A: `LIBRARY_DIR` (recommended).** Bind-mount your storage and point
`LIBRARY_DIR` at it:

```yaml
    environment:
      - LIBRARY_DIR=/library
    volumes:
      - nebulis-data:/app/data          # DB, settings, secrets, thumbnails, logs
      - /mnt/user/astrophotos:/library  # your big storage, mounted at LIBRARY_DIR
```

unRAID template: add a **Path** mapping `Container: /library` → your share, and a
**Variable** `LIBRARY_DIR` = `/library`.

`LIBRARY_DIR` must be an absolute path that exists in the container (a mount point
you declared). It overrides any library location stored in the database, so if
you moved a database from another machine that pointed the library at a
now-missing path, setting `LIBRARY_DIR` fixes it and the stale value is cleared on
the next start. While `LIBRARY_DIR` is set, **Settings → Storage** shows the path
as fixed and hides the move controls.

**Option B: bind-mount the default path.** No env var needed:

```yaml
    volumes:
      - nebulis-data:/app/data
      - /mnt/user/astrophotos:/app/data/library
```

Either way, moving an existing library onto the new disk is a manual copy: stop
the container, `cp -a` the old `library/` contents into the new location, then
start with the mount in place.

## Environment variables

| Variable          | Default            | Description                                                            |
| ----------------- | ------------------ | --------------------------------------------------------------------- |
| `PORT`            | `8080`             | HTTP listen port.                                                     |
| `NODE_ENV`        | `production`       | Leave as `production`.                                                |
| `ADVERTISED_HOST` | _(auto LAN IP)_    | Set to the host's LAN IP so UDP discovery returns a reachable address (see below). |
| `PUBLISHED_PORT`  | _(learned)_        | The host side of the port mapping. Learned when an admin uses the web app; set it only to override that. |
| `SERVER_HOSTNAME` | _(OS hostname)_    | Override the advertised hostname.                                     |
| `DATA_DIR`        | `/app/data`        | Where the DB, secrets, and notes live. Change only if you remap the volume. |
| `LIBRARY_DIR`     | `{DATA_DIR}/library` | Absolute path for the image library. Set this to a bind-mounted path to keep imported images on a separate disk from the database. While set, the library location is fixed here and cannot be changed from the app. A non-absolute value is ignored. See "Storing images on a separate disk" below. |
| `LOGS_DIR`        | `{DATA_DIR}/logs`  | Log output directory.                                                 |
| `LOG_LEVEL`       | `info`             | `trace`, `debug`, `info`, `warn`, or `error`.                        |
| `JWT_SECRET`      | _(auto-persisted)_ | Auth signing secret. Auto-generated into `/app/data/.jwt-secret` if unset. Set explicitly for fixed multi-instance deployments. |
| `DATA_KEY`        | _(auto-persisted)_ | Base64-encoded **32 bytes** used to encrypt stored telescope passwords. Auto-generated into `/app/data/.data-key` if unset. If you set it, keep it stable: changing it makes existing credentials undecryptable. |

### LAN discovery in Docker

With Docker's default bridge network, Bonjour (mDNS) and broadcast pings never
reach the container, so phones may not list the server on their own.

- **Apple TV, iPhone and iPad** also ping each address of their own network once
  when you search, which reaches the published `47890/udp` port. Keep that port
  published.
- **Android** pairs with the QR code in **Settings → Account → Devices**, or takes the
  address typed in.
- **On a Linux host** (NAS, Unraid, Raspberry Pi), host networking makes every
  kind of discovery work as on a native install. Replace the `ports:` block with:

  ```yaml
  network_mode: host
  ```

  Host networking does not help on Docker Desktop for Mac or Windows.

If you map a different host port (`9090:8080`), the server learns it the first
time an admin signs in to the web app at `http://<host>:9090` and hands that port out from
then on (kept in `/app/data/.published-port`). Set `PUBLISHED_PORT=9090` to fix
it by hand, for example when the web app is only reached through a reverse proxy. `ADVERTISED_HOST` is optional:
the apps take the server's address from the reply itself, and inside a
container the reply never names the unreachable bridge address.

---

## Health check

The image ships a built-in healthcheck against:

```
GET http://127.0.0.1:${PORT}/api/v1/health
```

It follows `PORT` (8080 by default), so a compose file that changes the port needs no healthcheck of its own.

Check status with `docker ps` (look for `healthy`) or `docker inspect`.

---

## Updating

```bash
# Compose
docker compose pull && docker compose up -d

# Plain docker
docker pull ghcr.io/nebulis-app/nebulis:latest
docker stop nebulis && docker rm nebulis
# re-run the `docker run …` command above
```

Because `/app/data` is a persistent volume, your database, settings, logins, and
telescope credentials survive the upgrade. To make a full copy, or to move to another
machine, see [Back up, restore and upgrade](https://github.com/nebulis-app/nebulis/blob/main/docs/BACKUP.md).
