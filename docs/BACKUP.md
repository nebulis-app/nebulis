# Back up, restore and upgrade

This page shows how to copy everything Nebulis knows, bring it back after a disk
fails, move to a new computer, and upgrade safely.

## What to copy

Two folders hold everything.

| Folder | What is in it |
|---|---|
| Data folder | The database (notes, favorites, plans, accounts, settings), thumbnails, database backups, and two hidden key files |
| Library folder | Your pictures. It is inside the data folder unless you moved it |

**Settings → Storage → Location** shows where both are. The data folder is normally here:

| System | Data folder |
|---|---|
| macOS | `~/Library/Application Support/Nebulis` |
| Windows | `C:\ProgramData\Nebulis\data` |
| Docker | the volume mounted at `/app/data` |

Folders you linked are your own files and are not in either one. Back those up yourself.

### What the built-in tools cover

| Tool | Pictures | Notes, accounts and settings |
|---|---|---|
| **Settings → Storage → Archive** | Yes | No |
| **Settings → Storage → DB Backups** | No | Yes, but on the same disk until you download one |
| A copy of both folders, as below | Yes | Yes |

## Stop and start Nebulis

Stop Nebulis before you copy or replace its data folder. A copy made while it runs can be
damaged.

| System | Stop | Start |
|---|---|---|
| macOS | Nebulis icon in the menu bar → **Stop Service** | **Start Service** |
| Windows | Nebulis icon in the system tray → **Stop Service** | **Start Service** |
| Docker | `docker compose down` | `docker compose up -d` |

On macOS and Windows, **Quit** only closes the icon. The server keeps running.

## Make a full copy

### macOS and Windows

1. Stop Nebulis.
2. Copy the whole data folder to another disk. Copy the folder itself, not the files you
   can see in it, so that the hidden files come along.
3. If your library is somewhere else, copy that folder too.
4. Start Nebulis.

### Docker

1. Find the name of your volume. Compose usually puts the project's name in front, as in
   `nebulis_nebulis-data`.

   ```bash
   docker volume ls
   ```

2. Stop Nebulis.

   ```bash
   docker compose down
   ```

3. Save the volume to a file in the current folder. Use your volume's name.

   ```bash
   docker run --rm -v nebulis_nebulis-data:/data:ro -v "$PWD":/backup alpine tar czf /backup/nebulis-data.tgz -C /data .
   ```

4. If you use `LIBRARY_DIR` or mounted the library from the host, copy that folder too.
5. Start Nebulis, and move `nebulis-data.tgz` to another disk.

   ```bash
   docker compose up -d
   ```

If `/app/data` is a folder on your host instead of a volume, copy that folder while
Nebulis is stopped.

## Restore, or move to a new computer

1. Install Nebulis on the new computer. Use the same version as your copy, or a newer one.
   With Docker, copy your compose file there and run `docker compose create`, which
   prepares everything without starting it.
2. On macOS or Windows, stop it.
3. Replace its data folder with your copy.
   - **macOS and Windows:** rename the new data folder, then put your copy in its place
     under the original name.
   - **Docker:** unpack your copy into the new volume. `docker volume ls` shows its name.

     ```bash
     docker run --rm -v nebulis_nebulis-data:/data -v "$PWD":/backup alpine tar xzpf /backup/nebulis-data.tgz -C /data
     ```

4. If the library was somewhere else, connect that disk or copy the folder back.
5. Start Nebulis and sign in with your usual account.

Then check three things:

- **The library.** If Nebulis says it is unavailable, open **Settings → Storage →
  Location**, choose the folder it is in now, and tick **Use an existing library**.
- **Linked folders and the archive.** Their paths may be different on the new computer.
  Both are under **Settings → Storage**.
- **Phones and TVs.** If the computer has a new address, connect them again with the QR
  code in **Settings → Account → Devices**.

Do not leave both copies running. Each would import from your telescopes by itself.

### If you have only a database backup

A database backup brings back notes, accounts and settings, but no pictures. Follow
[Going back to an older version](DOWNGRADE.md) from step 1, without installing an older
version. Then restore the pictures from the archive with **Settings → Storage → Archive →
Browse archive**.

## If Nebulis says it cannot open its database

From 2.4.0 on, Nebulis does not start on a database that is damaged, or that is missing from
a data folder it has used before. It shows a page that says which it is and names your newest
backup, and it changes nothing. Every other page, and the phone and TV apps, wait until this is fixed.

1. Stop Nebulis.
2. In the data folder, move `nebulis.db`, `nebulis.db-wal` and `nebulis.db-shm` somewhere
   else, if they are there.
3. Copy the newest file in `backups/` into the data folder and name the copy `nebulis.db`, or
   use the one from your own copy of the data folder.
4. Start Nebulis.

To start over with an empty database instead, also move the hidden files `.last-version`,
`.jwt-secret` and `.data-key` out of the data folder before you start Nebulis. Keep them: a
backup needs the same `.data-key` to read saved telescope passwords. The first person to open it then creates the
administrator account, as on a new install.

## Upgrade

Nebulis saves its database before a new version changes it. For a large upgrade, make a
full copy as well.

### Docker

```bash
docker compose pull && docker compose up -d
```

### macOS and Windows

Open **Settings → Updates** and install the new version, or download the installer from
[nebulis.app](https://nebulis.app/install/) and run it over the old one. Keep the installer
of the version you have now, in case you want to go back.

To go back, see [Going back to an older version](DOWNGRADE.md).
