/**
 * Feature flag for the Framing & Mosaic planner. Kept around in case a future
 * change needs to hide it again quickly (e.g. while the DSS cutout source is
 * unavailable); flip to `false` to pull the entry-point buttons on the object,
 * observation detail, planner and catalogs pages. The planner spans
 * `components/catalogs/FramingModal.tsx`, `src/lib/telescopeFov.ts`,
 * `src/hooks/useResolvedFov.ts` (the Planner list's and Catalogs board's fit
 * badges), and `GET /api/catalog/:id/sky`.
 *
 * Lives here rather than in the modal so the pages that read it do not import a
 * component file for a constant (the react-refresh rule).
 */
export const FRAMING_MOSAIC_ENABLED: boolean = true;
