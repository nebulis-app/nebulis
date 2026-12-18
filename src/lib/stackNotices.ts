/** Finished and failed stacks the person has closed. They drop off the page by themselves after a day, so this lasts until a reload. */
const dismissed = new Set<string>();
export const dismissStack = (runId: string): void => { dismissed.add(runId); };
export const isStackDismissed = (runId: string): boolean => dismissed.has(runId);
