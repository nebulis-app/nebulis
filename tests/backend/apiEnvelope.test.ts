import { describe, it, expect, vi, beforeEach } from 'vitest';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { log } from '../../server/lib/logger';

vi.mock('../../server/lib/logger', () => ({ log: { error: vi.fn(), warn: vi.fn() } }));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mockRes(): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const res: any = {
    statusCode: 200,
    status(code: number) { this.statusCode = code; return this; },
    _jsonData: null,
    _originalJson: null,
  };
  // Store original json
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  res._originalJson = (data: any) => { res._jsonData = data; return res; };
  res.json = res._originalJson;
  return res;
}

function mockReq() {
  return {} as Record<string, unknown>;
}

describe('apiEnvelope middleware', () => {
  it('attaches apiSuccess method', () => {
    const req = mockReq();
    const res = mockRes();
    const next = vi.fn();

    apiEnvelope(req, res, next);
    expect(typeof res.apiSuccess).toBe('function');
    expect(next).toHaveBeenCalled();
  });

  it('attaches apiError method', () => {
    const req = mockReq();
    const res = mockRes();
    const next = vi.fn();

    apiEnvelope(req, res, next);
    expect(typeof res.apiError).toBe('function');
  });

  it('apiSuccess wraps data correctly', () => {
    const req = mockReq();
    const res = mockRes();
    const next = vi.fn();

    apiEnvelope(req, res, next);
    res.apiSuccess({ test: true }, { page: 1 });

    expect(res._jsonData).toEqual({
      ok: true,
      data: { test: true },
      meta: { page: 1 },
    });
  });

  it('apiSuccess works without meta', () => {
    const req = mockReq();
    const res = mockRes();
    const next = vi.fn();

    apiEnvelope(req, res, next);
    res.apiSuccess({ hello: 'world' });

    expect(res._jsonData).toEqual({
      ok: true,
      data: { hello: 'world' },
    });
  });

  it('apiError sets status and error envelope', () => {
    const req = mockReq();
    const res = mockRes();
    const next = vi.fn();

    apiEnvelope(req, res, next);
    res.apiError(404, 'NOT_FOUND', 'Resource not found');

    expect(res.statusCode).toBe(404);
    expect(res._jsonData).toEqual({
      ok: false,
      data: null,
      error: {
        code: 'NOT_FOUND',
        message: 'Resource not found',
      },
    });
  });

  it('auto-wraps plain json calls on success', () => {
    const req = mockReq();
    const res = mockRes();
    const next = vi.fn();

    apiEnvelope(req, res, next);
    res.json({ plain: 'data' });

    expect(res._jsonData.ok).toBe(true);
    expect(res._jsonData.data).toEqual({ plain: 'data' });
  });

  it('auto-wraps error json calls', () => {
    const req = mockReq();
    const res = mockRes();
    const next = vi.fn();

    apiEnvelope(req, res, next);
    res.statusCode = 500;
    res.json({ error: 'something broke' });

    expect(res._jsonData.ok).toBe(false);
    expect(res._jsonData.error.message).toBe('something broke');
  });

  it('passes through already-wrapped responses', () => {
    const req = mockReq();
    const res = mockRes();
    const next = vi.fn();

    apiEnvelope(req, res, next);
    const alreadyWrapped = { ok: true, data: { foo: 'bar' } };
    res.json(alreadyWrapped);

    expect(res._jsonData).toEqual(alreadyWrapped);
  });
});

describe('apiEnvelope logs server errors', () => {
  beforeEach(() => vi.clearAllMocks());

  function setup() {
    const req = { method: 'POST', baseUrl: '/api/v1/library', path: '/import', headers: {} } as unknown as Record<string, unknown>;
    const res = mockRes();
    res.locals = {};
    apiEnvelope(req as never, res, vi.fn());
    return res;
  }

  it('logs apiError(500)', () => {
    setup().apiError(500, 'X', 'disk full');
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledWith(expect.objectContaining({ status: 500, code: 'X', message: 'disk full', method: 'POST', path: '/api/v1/library/import' }), 'api_error');
  });

  it('logs res.status(500).json({ error })', () => {
    setup().status(500).json({ error: 'disk full' });
    expect(log.error).toHaveBeenCalledWith(expect.objectContaining({ status: 500, code: 'INTERNAL_ERROR', message: 'disk full' }), 'api_error');
  });

  it('logs an already wrapped 500 body', () => {
    setup().status(500).json({ ok: false, data: null, error: { code: 'Y', message: 'no space' } });
    expect(log.error).toHaveBeenCalledWith(expect.objectContaining({ code: 'Y', message: 'no space' }), 'api_error');
  });

  it.each([502, 503, 504])('logs %i as a warning, so a telescope that is off does not fill the error log', status => {
    setup().apiError(status, 'UNREACHABLE', 'no answer');
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.error).not.toHaveBeenCalled();
  });

  it('does not log a 404', () => {
    setup().apiError(404, 'NOT_FOUND', 'gone');
    expect(log.error).not.toHaveBeenCalled();
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('does not log twice when the error is already logged', () => {
    const res = setup();
    res.locals.errorLogged = true;
    res.apiError(500, 'X', 'disk full');
    expect(log.error).not.toHaveBeenCalled();
  });
});
