// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import {
  offerMarkProcessed, dismissMarkProcessed, markProcessedOffer,
} from '../../src/lib/markProcessedPrompt';
import type { AstroObject } from '../../src/types';

/** After someone uploads a processed image, ask once whether an object still marked Processing is now Processed. */
const object = (id: string, processingStatus: AstroObject['processingStatus']) =>
  ({ id, name: `Name of ${id}`, processingStatus }) as AstroObject;
const load = (...objects: AstroObject[]) => () => Promise.resolve(objects);

beforeEach(() => {
  localStorage.clear();
  dismissMarkProcessed();
});

describe('the "Mark as processed?" offer', () => {
  it('is made for an object that is Processing, with its name', async () => {
    await offerMarkProcessed('M31', load(object('M31', 'processing')));
    expect(markProcessedOffer()).toEqual({ objectId: 'M31', name: 'Name of M31' });
  });

  it.each(['unprocessed', 'processed'] as const)('is not made when the object is %s', async status => {
    await offerMarkProcessed('M31', load(object('M31', status)));
    expect(markProcessedOffer()).toBeNull();
  });

  it('is not made twice for one object, even after being dismissed or ignored', async () => {
    await offerMarkProcessed('M31', load(object('M31', 'processing')));
    dismissMarkProcessed();
    await offerMarkProcessed('M31', load(object('M31', 'processing')));
    expect(markProcessedOffer()).toBeNull();
    // Another object still gets its own.
    await offerMarkProcessed('M42', load(object('M42', 'processing')));
    expect(markProcessedOffer()?.objectId).toBe('M42');
  });

  it('is not used up by an upload made while the object was not Processing', async () => {
    await offerMarkProcessed('M31', load(object('M31', 'unprocessed')));
    await offerMarkProcessed('M31', load(object('M31', 'processing')));
    expect(markProcessedOffer()?.objectId).toBe('M31');
  });

  it('never turns a finished upload into an error', async () => {
    await expect(offerMarkProcessed('M31', () => Promise.reject(new Error('offline')))).resolves.toBeUndefined();
    expect(markProcessedOffer()).toBeNull();
  });
});
