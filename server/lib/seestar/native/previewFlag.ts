/** Which telescopes have a preview view of Nebulis's own running (see `previewView.ts`). A leaf, so the imaging service can clear it without a cycle. */
const previewing = new Set<string>();

export const previewRunning = (id: string): boolean => previewing.has(id);
export const markPreview = (id: string): void => { previewing.add(id); };

/** Takes the preview off the record without telling the telescope: a run or plan is replacing the view, and a stop sent now would cancel it. */
export function forgetPreview(id: string): boolean {
  return previewing.delete(id);
}
