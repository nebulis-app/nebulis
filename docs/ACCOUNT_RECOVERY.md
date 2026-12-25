# Resetting a forgotten password

Nebulis has no "forgot password" link in the web interface. That is deliberate:
anyone who could reach the web page could use it to take over the account. Resets
are done from the computer that runs the Nebulis server, by running the Nebulis
program with a recovery flag. You need to be signed in to that machine (or able
to run a terminal on it).

The reset edits the local database directly. It does not need an internet
connection and never touches Cloudflare or your account elsewhere.

## Before you start

It is cleanest to stop the Nebulis service first, so nothing else is using the
database while you reset it.

- **Windows**: right-click the Nebulis icon in the system tray and choose
  "Stop Service" (or open Services, find "Nebulis", and stop it).
- **macOS**: click the Nebulis icon in the menu bar and choose "Stop Service".
- **Docker**: leave the container running. The commands below run inside it.

On Windows, open Command Prompt with **Run as administrator** (right-click it in
the Start menu). The database in `C:\ProgramData\Nebulis` is owned by the service,
and a normal Command Prompt can read it but not change it. Without administrator
rights you will see "attempt to write a readonly database".

You can also reset without stopping it; the tool waits briefly for the database
to be free. Restart the service the same way when you are done.

## See which accounts exist

If you are not sure of the exact username, list the accounts first.

**Windows** (open Command Prompt):
```
"C:\Program Files\Nebulis\nebulis.exe" --list-users
```

**macOS** (open Terminal):
```
/Applications/Nebulis.app/Contents/Helpers/nebulis --list-users
```

**Docker** (in the folder that holds your `compose.yaml`):
```
docker compose exec nebulis node server/index.js --list-users
```

If you run Nebulis from a copy of the repository, its compose file is in the
`docker` folder. Run the Docker commands on this page from there.

It prints each account's username and role, for example:
```
  Accounts:
    - jsmith  (admin)  "Jamie Smith"
```

## Reset the password

Replace `<username>` with the account name from the list.

**Windows**:
```
"C:\Program Files\Nebulis\nebulis.exe" --reset-password <username>
```

**macOS**:
```
/Applications/Nebulis.app/Contents/Helpers/nebulis --reset-password <username>
```

**Docker**:
```
docker compose exec nebulis node server/index.js --reset-password <username>
```

The tool prints a new randomly generated password:
```
  Password reset for "jsmith" (admin).

    New password:  6lPRf6CQdCFW

  Log in with that. An administrator can set a new one under Settings > Account > Users.
```

Sign in with that password. If you are an administrator, you can then set one you
will remember under **Settings -> Account -> Users -> Edit**. If you are not, ask
an administrator to do that, or set your own with the next command.

### Setting a specific password instead

Add the password you want as a second value:
```
"C:\Program Files\Nebulis\nebulis.exe" --reset-password <username> MyNewPassw0rd
```

## If it says "No database found"

The tool looks for the database in the standard location:

- Windows: `C:\ProgramData\Nebulis\data\nebulis.db`
- macOS: `~/Library/Application Support/Nebulis/nebulis.db`
- Docker: `/app/data/nebulis.db`

If you moved your data elsewhere, point the tool at it with `DATA_DIR`:

**Windows** (Command Prompt):
```
set DATA_DIR=D:\NebulisData
"C:\Program Files\Nebulis\nebulis.exe" --reset-password <username>
```

**macOS** (Terminal):
```
DATA_DIR="/path/to/your/data" /Applications/Nebulis.app/Contents/Helpers/nebulis --reset-password <username>
```

## If no accounts exist

If `--list-users` shows no accounts, the database has none yet. Just open the web
interface; with no accounts, Nebulis lets you in to create the first one.
