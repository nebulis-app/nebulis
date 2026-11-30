# Processing archives and `report.json`

A processing project uploaded to an object (Object page → Project) is usually a zip. When it is, Nebulis opens it on the object page and shows:

- the **final image(s)**, linked to the object's processed images when the names match;
- the **report**, when the archive has a `report.json`: stages with their measurements, the proposal, the decision and a preview;
- the **processing log** as plain text;
- the **file list**, with a download for each file and for the whole archive.

Nebulis reads the zip's central directory and streams only the file you open, so a 3–4 GB archive is never unpacked.

> **Status: proposal.** Format version 1 below is a first draft, to be agreed before tools depend on it.

## The report format, version 1

Put a `report.json` in the archive. It can sit at the root or in a folder. If there is more than one, Nebulis uses the one closest to the root that declares `"format": "nebulis-processing-report"`. A `report.json` without that header belongs to some other tool: Nebulis lists it as a plain file and shows no warning, so a tool can keep its own `report.json` and put this one in a subfolder. Paths inside the report are relative to the folder that holds `report.json` and use `/`.

```json
{
  "format": "nebulis-processing-report",
  "version": 1,
  "tool": { "name": "astroagent", "version": "0.9.0" },
  "target": { "name": "M31" },
  "createdAt": "2026-11-20T21:14:03Z",
  "summary": "HaRGB run from three nights, 6h12m integration.",
  "stages": [
    {
      "name": "Background extraction",
      "measurements": [
        { "label": "Background median", "value": 0.0123, "unit": "ADU" }
      ],
      "proposal": "Apply DBE with 24 samples per row, subtraction.",
      "decision": "accepted",
      "decisionNote": "Optional reason for the decision.",
      "preview": "previews/01-background.jpg"
    }
  ],
  "finals": [{ "path": "finals/M31_final.tif", "title": "M31 HaRGB" }],
  "log": "processing.log"
}
```

A complete example is in [`tests/backend/fixtures/processing-report.v1.json`](../tests/backend/fixtures/processing-report.v1.json).

| Field | Required | Meaning |
|---|---|---|
| `format` | yes | Always `"nebulis-processing-report"`. |
| `version` | yes | `1`. Nebulis refuses a version it does not know and says so. |
| `tool.name`, `tool.version` | name only | The program that wrote the report. |
| `target.name` | no | The object as the tool named it. |
| `createdAt` | no | When the run finished, ISO 8601. |
| `summary` | no | A short paragraph of plain text. |
| `stages[]` | no | The stages in the order they ran. |
| `stages[].name` | yes | The stage name. |
| `stages[].measurements[]` | no | `label` (text), `value` (number or text), optional `unit`. |
| `stages[].proposal` | no | What the tool proposed, plain text. |
| `stages[].decision` | no | One of `accepted`, `rejected`, `adjusted`, `skipped`. |
| `stages[].decisionNote` | no | Why, plain text. |
| `stages[].preview` | no | An image in the archive showing the result of the stage. PNG, JPEG, WebP or GIF, up to 50 MB. |
| `finals[]` | no | `path` of each final image, optional `title`. |
| `log` | no | `path` of the processing log. |

Fields Nebulis does not know are ignored, so a tool can add its own. All text is shown as plain text: HTML or Markdown in a field appears as written, never rendered. Limits: `report.json` up to 1 MB, 500 stages, 200 measurements per stage, 100 finals, 20,000 characters per text block.

A report that fails these rules is not shown. The object page says why, and still shows the finals, log and files found by the rules below.

## Without a report

- **Finals**: image files (PNG, JPEG, WebP, GIF, TIFF, XISF, FITS) in a folder called `final` or `finals`, or whose name has `final` as a word of its own: `M31_final.tif`, `final-HOO.xisf`, not `finalize.png`.
- **Log**: the `*.log` file closest to the root, preferring one with `processing` in its name.

## Matching processed images

A final is linked to one of the object's processed images with the same file name, or else the same name without the extension (`M31_final.tif` matches an uploaded `M31_final.jpg`).

## Safety

- Nothing from the archive is rendered as HTML. A documentation page (`.html`, `.md`, `.pdf`) is listed and downloadable only.
- Only PNG, JPEG, WebP and GIF are ever shown inline. Every other file is served as a download.
- Entries with absolute paths, `..`, drive letters or control characters are left out of the list and cannot be fetched.
- An entry that unpacks to more bytes than the archive declares is cut off.
- Encrypted entries, and compression other than stored or deflate, are listed but cannot be opened; the whole archive still downloads.
