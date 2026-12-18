import type { ProjectDetail } from './api/projects';

type Picture = ProjectDetail['pictures'][number];

/** A FITS picture can be processed: a Nebulis stack, or an uploaded one. */
export const canProcess = (picture: Picture): boolean => /\.fits?$/i.test(picture.originalName);

/** The one Process in a project's header opens. */
export const newestToProcess = (pictures: Picture[]): Picture | undefined =>
  pictures.filter(canProcess).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))[0];
