# Writing a Nebulis plugin

A plugin is a program of yours that runs next to Nebulis, never inside it. Nebulis calls it over HTTP, and it reads Nebulis through the public API with its own key. It can:

- read what the admin approved (its **scopes**);
- be told when something happens (**events**);
- add panels and actions to the web app (**ui**), as data Nebulis draws itself.

[`example/night-log.mjs`](example/night-log.mjs) does all of it in one file with no dependencies. Start from it.

To see a plugin at work first, click **Try the demo plugin** in **Settings → Plugins**. Nebulis serves that same Night log itself and installs it like any plugin, so nothing has to run beside it. Remove it when you are done.

A tool that only **reads** Nebulis (a script, an app on another computer) needs none of the HTTP side: no server, no `baseUrl`. Paste a manifest of a few lines in **Add a plugin → Paste the manifest**, copy the key, and call the API with it:

```json
{
  "apiVersion": 1,
  "id": "dev.example.my-script",
  "name": "My script",
  "version": "1.0.0",
  "scopes": [{ "scope": "library:read", "reason": "Export my nights" }]
}
```

## Reference schemas

Your Nebulis serves them without sign-in. They are generated from the checks Nebulis runs, so they always match your version:

| URL | Describes |
| --- | --- |
| `/api/v1/plugins/schema/manifest.json` | the manifest |
| `/api/v1/plugins/schema/panel.json` | what a panel answers |
| `/api/v1/plugins/schema/action.json` | what an action answers |

Set your manifest's `$schema` to the first one to get completion and checks in your editor. Nebulis ignores the key.

## 1. The manifest

Serve it as JSON at any URL Nebulis can reach, or give its text to the admin. In **Settings → Plugins → Add a plugin**, the admin pastes the URL, or picks **Paste the manifest** and pastes the text. Nebulis shows what the plugin asks for, and the admin may untick any scope. A plugin installed from its URL is updated with **Check for update**; one pasted, by pasting its newer manifest.

```json
{
  "$schema": "http://nebulis:5050/api/v1/plugins/schema/manifest.json",
  "apiVersion": 1,
  "id": "dev.example.night-log",
  "name": "Night log",
  "version": "1.0.0",
  "baseUrl": "http://night-log:8787",
  "health": "/health",
  "scopes": [{ "scope": "library:read", "reason": "Read nights and frames for the panels" }],
  "events": ["session.imported", "night.ended"],
  "ui": [
    { "id": "summary", "slot": "observation.side", "title": "Night log", "path": "/panels/night" }
  ]
}
```

`baseUrl` is where Nebulis calls the plugin. A plugin on your own machine or home network needs **Allow the local network** ticked at install. Leave `baseUrl` out only if Nebulis never has to call the plugin: no `health`, no `ui`, and `"eventDelivery": "poll"` if it lists `events`.

## 2. The key

Nebulis shows the plugin key (`nebp_…`) **once**, at install. Give it to the plugin; the example reads it from `NEBULIS_KEY`. Send it as `Authorization: Bearer nebp_…` on every API call.

- A plugin key only reads, and only within its scopes. It never acts as a user.
- `GET /api/v1/plugins/me` tells the plugin its scopes, its events and its signing secret.
- The admin can make a new key at any time. The old one stops at once, and the signing secret changes with it.

## 3. Signatures

Every call Nebulis makes to the plugin (events, panels, actions) carries:

```
X-Nebulis-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
```

The HMAC uses the signing secret from `/plugins/me`. Panel GETs are signed over an empty body. Refuse a call whose HMAC doesn't match or whose `t` is more than five minutes off. When a check fails, read the secret again once: the admin may have made a new key. `verifySignature` in the example does this in ten lines.

## 4. Events

Each event is `{ id, type, occurredAt, data }`, with ids and dates only; read the rest through the API. Nebulis posts it to `baseUrl + /events`; answer 2xx. When the plugin doesn't answer, Nebulis tries again after 1 min, 5 min, 30 min, 2 h and 12 h.

A plugin Nebulis can't reach sets `"eventDelivery": "poll"` and reads `GET /api/v1/plugins/me/events?after=<last id>` instead. Events are kept 7 days.

An event is sent only when the plugin's scopes cover it. Names Nebulis doesn't know are ignored, so you can list newer ones.

## 5. Panels and actions

Each `ui` entry puts something in a **slot** of the web app:

| Slot | Where | Needs |
| --- | --- | --- |
| `object.tab` | a tab on an object's page | `library:read` |
| `observation.side` | a panel on a night's page | `library:read` |
| `observation.actions` | an action in a night's … menu | `library:read` |
| `dashboard.card` | a card on the Library page | none |
| `planner.suggestions` | a panel in the Planner | `planner:read` |

**A panel.** Nebulis calls `GET baseUrl + path?objectId=…&date=…` and expects `{ "blocks": [...] }` **within 3 s**. Anything else (an error, HTML, a block it doesn't know, or too slow) shows *Plugin unavailable*, and the rest of the page is unaffected.

**An action.** Nebulis calls `POST baseUrl + path` with `{ "objectId": …, "date": … }` and expects `{ "message"?, "blocks"? }` within 10 s. Only admins can run it, unless the entry says `"role": "viewer"`.

**Blocks.** There are seven:

| Block | Holds |
| --- | --- |
| `markdown` | paragraphs, lists, **bold**, *italic*, `code` and links; HTML is shown as text |
| `keyValue` | key and value pairs |
| `list` | a list |
| `table` | a table |
| `image` | a picture |
| `link` | a link |
| `card` | a title over other blocks; cards don't nest |

`panel.json` gives the fields and limits of each block.

- **Links:** an http(s) address, or a path of the Nebulis (`/object/M31`).
- **Images:** a path. `/api/…` is a Nebulis image. Any other path is fetched from the plugin through Nebulis: PNG, JPEG, WebP or GIF, 5 MB at most.

## Running the example

```sh
NEBULIS_URL=http://localhost:5050 PUBLIC_URL=http://localhost:8787 node docs/plugins/example/night-log.mjs
```

1. In **Settings → Plugins → Add a plugin**, paste `http://localhost:8787/nebulis-plugin.json` and tick **Allow the local network**.
2. Install, copy the key, then restart the plugin with `NEBULIS_KEY=nebp_…`.
3. Open a night, an object or the Library page to see its panels. Run **Mark as reviewed** from a night's … menu.

When Nebulis runs in Docker, run the plugin on the same Docker network and use the container names in both URLs (`NEBULIS_URL=http://nebulis:5050`, `PUBLIC_URL=http://night-log:8787`).
