import { ApiRequestError } from './api/client';

/** The parts of a react-query result a failed screen needs. */
export interface QueryLike {
  isError: boolean;
  data: unknown;
  error: unknown;
  isFetching: boolean;
  refetch: () => unknown;
}

/** The queries that failed with nothing older to show. One that failed on a refresh still has its last answer, which
 *  stays on screen. */
export function failedQueries(queries: QueryLike[]): QueryLike[] {
  return queries.filter(q => q.isError && q.data === undefined);
}

/**
 * A query that failed with nothing to show stays failed while it is asked again. React Query calls such a retry
 * "pending" again, so a page that polls would blink back to its empty state on every try.
 */
export function heldFailure(q: QueryLike & { errorUpdatedAt: number }): QueryLike {
  return {
    isError: q.isError || (q.data === undefined && q.errorUpdatedAt > 0),
    data: q.data,
    error: q.error,
    isFetching: q.isFetching,
    refetch: q.refetch,
  };
}

/** The server answered, and it has no such thing. That is an answer, not a failure to load. */
export function isNotFound(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404;
}
