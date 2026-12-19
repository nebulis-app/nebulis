import { Router, Request, Response } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { createBook, deleteBook, getBook, listBooks, updateBook } from '../lib/books.js';
import { BookPatchBodySchema, BookPictureSizeQuerySchema, BookPostBodySchema } from '../lib/bookSchemas.js';
import { bookPictureSize } from '../lib/bookPictureSize.js';

const router = Router();

// GET /api/v1/books
router.get('/', (_req: Request, res: Response) => {
  res.apiSuccess(listBooks());
});

// GET /api/v1/books/picture-size?path=: a library picture's size in pixels, for the editor's resolution check.
router.get('/picture-size', async (req: Request, res: Response) => {
  const parsed = BookPictureSizeQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.apiError(400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query');
    return;
  }
  const size = await bookPictureSize(parsed.data.path);
  if (!size) {
    res.apiError(404, 'NOT_FOUND', 'No picture at that path');
    return;
  }
  res.apiSuccess(size);
});

// GET /api/v1/books/:id
router.get('/:id', (req: Request, res: Response) => {
  const book = getBook(String(req.params.id));
  if (!book) {
    res.apiError(404, 'NOT_FOUND', 'Book not found');
    return;
  }
  res.apiSuccess(book);
});

// POST /api/v1/books
router.post('/', requireAdmin, (req: Request, res: Response) => {
  const parsed = BookPostBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  res.apiSuccess(createBook(parsed.data));
});

// PATCH /api/v1/books/:id
router.patch('/:id', requireAdmin, (req: Request, res: Response) => {
  const parsed = BookPatchBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const book = updateBook(String(req.params.id), parsed.data);
  if (!book) {
    res.apiError(404, 'NOT_FOUND', 'Book not found');
    return;
  }
  res.apiSuccess(book);
});

// DELETE /api/v1/books/:id
router.delete('/:id', requireAdmin, (req: Request, res: Response) => {
  if (!deleteBook(String(req.params.id))) {
    res.apiError(404, 'NOT_FOUND', 'Book not found');
    return;
  }
  res.apiSuccess({ deleted: true });
});

export { router as booksRouter };
