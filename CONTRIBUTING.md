# Contributing to Nebulis

Thanks for helping. This covers both public repos: [nebulis](https://github.com/nebulis-app/nebulis) (server and web app) and [nebulis-mac-client](https://github.com/nebulis-app/nebulis-mac-client) (Mac app).

## Before you write code

- **Bugs:** open an [issue](https://github.com/nebulis-app/nebulis/issues).
- **Ideas and design questions:** start a [Discussion](https://github.com/nebulis-app/nebulis/discussions) or ask on Discord. Please do this before writing a large feature.
- **Security problems:** follow [SECURITY.md](SECURITY.md). Don't open a public issue.

## Setup

You need Node 24 and pnpm 10.

```sh
pnpm install
pnpm run dev
```

## How your change gets in

Both public repos are generated from a private source tree, so a pull request is not merged in the usual way.

1. A maintainer ports your change into the private tree by hand. It may be adjusted on the way.
2. The next sync publishes it to `main`.
3. The pull request is then marked Merged. That merge commit changes no files, because the code arrived with the sync. You are credited in the changelog.

If your PR shows Merged and you can't find the change in `main`, say so in a comment on the PR.

In the Mac repo, commits made there directly are replaced on the next sync. Changes reach it only through the private source.

## Working on the beta

`beta` holds the next version while it is still being worked on. To build on it:

1. Branch from `beta`, and open your pull request against `beta`.
2. It is ported like any other PR, and marked Merged once a later sync has carried the code back to `beta`.

`beta` only moves forward, so pull it as you would any shared branch. It is only as current as the last sync from the private tree. A fix for the released version still goes to `main`.

Testers can run `ghcr.io/nebulis-app/nebulis:beta`, or pick an installer from the [pre-releases](https://github.com/nebulis-app/nebulis/releases).

## Keep a PR small

- One feature or fix per PR. If parts of it could ship on their own, send them separately.
- Independent PRs are easiest to port. If yours depends on another open PR, that's fine: write `Stacked on #N` at the top of the description and say which commits are new.
- You don't need to keep your branch up to date with `main`. If you want to, merging `main` in or rebasing and force-pushing your own branch are both fine.

## UI changes

If your PR changes anything a person can see, check it against the [design standard](docs/DESIGN.md) before you send it. It has a [checklist](docs/DESIGN.md#10-checklist-before-you-open-a-pull-request) at the end. The ones that come up most:

- Use the shared `Button`, `Select`, `Checkbox` and the looks in `components/filters/selection.ts`. Don't style a new one on the page, and don't write a bare `<select>`.
- Colors come from the `slate-*`, `accent-*` and `action` tokens, never a hex or `amber-*`. That is what makes the four themes work.
- One filled amber button per view. Other amber actions are the quiet button.
- A selected tab, a selected choice and an active filter each have their own look (section 2.5). Pick by what the control does.
- A delete is filled red only on its confirm step.
- Controls are 40px tall with a 12px radius. Cards have a 16px radius, a 1px border and no resting shadow.
- Icon-only buttons have an `aria-label` and a 36 to 40px hit area.
- Look at it in Dark, Light, Space and Night, and at phone width.

`pnpm exec vitest run tests/frontend/designRulesGuard.test.ts` catches some of these.

## API rules

Phones, the TV and the Mac app keep running older builds against newer servers, and the other way round.

- Apps call `/api/v1`.
- Add, don't change. New fields and routes are fine. Renaming, removing or changing the meaning of an existing one breaks installed apps.
- Document a new route in `server/routes/openapi.ts`, or `openapiParity.test.ts` fails.
- A request field that can be empty is `.nullable().optional()`, never bare `.nullable()`. Swift leaves a nil field out instead of sending `null`. If the code downstream expects `null`, add `.transform(v => v ?? null)`.

A new or changed request field needs a test on each side.

### Server: missing, null and set

```ts
import { MyBodySchema } from '../../server/lib/mySchemas';

it.each([
  ['missing', {}],
  ['null', { note: null }],
  ['set', { note: 'Dew after midnight' }],
])('accepts a note that is %s', (_name, body) => {
  expect(MyBodySchema.safeParse(body).success).toBe(true);
});
```

### App: encode test

The app writes the JSON its real encoder produces, once with every optional nil (`minimal`) and once with every optional set (`full`). The test fails when the encoder's output no longer matches the file. In `WireFixtureTests`:

```swift
func testMyRequestMatchesTheWireFixtures() throws {
    try check(MyRequestBody(), "my-request.minimal.json")
    try check(MyRequestBody(note: "Dew after midnight"), "my-request.full.json")
}
```

The files live in the server repo, in `tests/fixtures/wire/ios/`. Clone it next to the Mac repo **in a folder named `nebulis-web`**, or these tests are skipped:

```sh
git clone https://github.com/nebulis-app/nebulis.git nebulis-web
```

Never write a fixture by hand. To generate it, run the test with `TEST_RUNNER_NEBULIS_WRITE_WIRE_FIXTURES=1`.

Then, in the server repo, export the schema through `WIRE_REQUEST_SCHEMAS` and register the request in `SCHEMA_FOR_REQUEST` in `tests/backend/wireContract.test.ts`.

## A PR is done when

### Checks pass

```sh
pnpm run typecheck
pnpm run typecheck:server
pnpm run lint
pnpm exec vitest run
pnpm run build
pnpm exec playwright test tests/e2e/<page>.spec.ts
```

Run the end-to-end specs of every page you touched. Vitest alone can miss a break there. The first time, install the browser with `pnpm exec playwright install chromium`.

For the Mac app:

```sh
xcodebuild -project NebulisDesktop/NebulisDesktop.xcodeproj -scheme NebulisDesktop \
  -configuration Debug CODE_SIGNING_ALLOWED=NO build
```

CI passes on `main`. If a test fails for you on an unchanged `main`, open an issue with the output and your OS.

### Text is translated

- Every new or changed string is in every language under `src/locales/` (currently en, de, es, fr, it, nl, pl and pt). This includes the Help page (`help.json`).
- The i18n tests in `tests/frontend/` pass.
- The Mac app's strings are in de, es, fr and nl.
- English is American English: color, center, catalog.

See [Contributing a translation](src/locales/CONTRIBUTING-TRANSLATIONS.md).

### The changelog has a line

Add it to `CHANGELOG.md` under `## Unreleased`, in `### New`, `### Updated`, `### Fixed` or `### Removed`, in that order. Write what the user will notice, short and plain, and credit yourself. A fix to something that hasn't been released yet belongs in its `New` entry, not under `Fixed`.

```md
## Unreleased
### Fixed
- **Short name of the problem:** what was wrong and what happens now. (thanks [@your-name](https://github.com/your-name))
```

### The description says

- What changed and why.
- Screenshots in light and dark for any UI change, and how you checked it against the [design standard](docs/DESIGN.md).
- What you could not test (device, telescope, OS, data).

## Mac, iPhone, iPad and Apple TV

The Mac app shares code with the other Apple apps. A change under `NebulisIOS/` can reach iPhone, iPad, Apple TV and the widgets, so say in the PR if you could only try it on a Mac.
