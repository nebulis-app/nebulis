import { describe, it, expect } from 'vitest';
import type { z } from 'zod';
import {
  BlogPostBodySchema, BlogPostPatchSchema, BlogSettingsSchema, BlogTargetCreateSchema, BlogTargetPatchSchema,
} from '../../server/lib/blog/blogSchemas';
import { AlbumBodySchema, AlbumPatchSchema } from '../../server/lib/share/shareSchemas';

/**
 * Every optional request field of the blog and series routes is `.nullable().optional()`: depending on the app
 * and its model, an empty field arrives as null or not at all. Each one is accepted missing, null and set; null
 * reads as missing (nothing changes), and a set value comes through as sent.
 */

type Case = { schema: z.ZodType; base: Record<string, unknown>; fields: Record<string, unknown> };

const CASES: Record<string, Case> = {
  'POST /blog/posts': {
    schema: BlogPostBodySchema,
    base: { kind: 'picture', title: 'M42' },
    fields: {
      slug: 'm42', body: 'Two nights.', status: 'draft', publishedAt: '2026-12-01', processedImageId: 'img-1',
      objectId: 'M42', night: '2026-11-30', hiddenFacts: ['moon'], tags: ['nebula'], autoTagsOff: ['winter'], fullSize: true,
    },
  },
  'PATCH /blog/posts/:id': {
    schema: BlogPostPatchSchema,
    base: {},
    fields: { kind: 'note', title: 'M42 again', slug: 'm42', body: 'More.', status: 'published', tags: [], fullSize: false },
  },
  'PATCH /blog/settings': {
    schema: BlogSettingsSchema,
    base: {},
    fields: {
      title: 'Backyard skies', subtitle: 'From the garden', author: 'J', accent: '#3366ff', about: 'Hello',
      lang: 'fr', publicUrl: 'https://example.org/',
    },
  },
  'POST /blog/targets (config)': {
    schema: BlogTargetCreateSchema,
    base: { kind: 'github', name: 'Pages', token: 't0ken', config: { owner: 'me', repo: 'blog' } },
    fields: {},
  },
  'PATCH /blog/targets/:id': {
    schema: BlogTargetPatchSchema,
    base: {},
    fields: { name: 'Pages', config: { owner: 'me', repo: 'blog', branch: 'gh-pages' }, token: 'new' },
  },
  'POST /albums': {
    schema: AlbumBodySchema,
    base: { title: 'Winter' },
    fields: { description: 'Winter nebulae', coverImageId: 'img-1', imageIds: ['img-1'], postIds: ['p1'], blog: 'listed' },
  },
  'PUT /albums/:id': {
    schema: AlbumPatchSchema,
    base: {},
    fields: { title: 'Winter', description: '', imageIds: [], blog: 'off' },
  },
};

/** Fields whose null means "clear it" (they were nullable before): null comes through as null. */
const NULL_CLEARS = new Set(['publishedAt', 'processedImageId', 'objectId', 'night', 'coverImageId']);

describe('optional request fields accept missing, null and a value', () => {
  for (const [route, c] of Object.entries(CASES)) {
    for (const [field, value] of Object.entries(c.fields)) {
      it(`${route}: ${field}`, () => {
        const missing = c.schema.safeParse(c.base);
        expect(missing.success).toBe(true);
        expect((missing.data as Record<string, unknown>)[field]).toBeUndefined();

        const nul = c.schema.safeParse({ ...c.base, [field]: null });
        expect(nul.success).toBe(true);
        expect((nul.data as Record<string, unknown>)[field]).toBe(NULL_CLEARS.has(field) ? null : undefined);

        const set = c.schema.safeParse({ ...c.base, [field]: value });
        expect(set.success).toBe(true);
        expect((set.data as Record<string, unknown>)[field]).toEqual(value);
      });
    }
  }

  it('a target\'s config fields too, each missing, null or set', () => {
    for (const field of ['owner', 'repo', 'branch', 'siteId']) {
      const config = { owner: 'me', repo: 'blog', branch: 'main', siteId: 'site-1' };
      const parse = (v: unknown) => BlogTargetPatchSchema.safeParse({ config: { ...config, [field]: v } });
      expect(parse('x1').data?.config?.[field as keyof typeof config]).toBe('x1');
      expect(parse(null).success).toBe(true);
      expect(parse(null).data?.config?.[field as keyof typeof config]).toBeUndefined();
      const without: Record<string, string> = { ...config };
      delete without[field];
      expect(BlogTargetPatchSchema.safeParse({ config: without }).success).toBe(true);
    }
  });

  it('still refuses what it refused: a bad value, an unknown field, a create without its required fields', () => {
    expect(BlogSettingsSchema.safeParse({ accent: 'blue' }).success).toBe(false);
    expect(BlogSettingsSchema.safeParse({ colour: '#ffffff' }).success).toBe(false);
    expect(BlogPostBodySchema.safeParse({ kind: 'picture', title: null }).success).toBe(false);
    expect(AlbumBodySchema.safeParse({ title: null }).success).toBe(false);
    expect(BlogTargetCreateSchema.safeParse({ kind: 'github', name: 'P', token: 't', config: { owner: null, repo: 'blog' } }).success).toBe(false);
  });
});
