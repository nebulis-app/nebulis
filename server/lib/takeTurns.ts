/**
 * For work that goes through many objects or nights on the server's only thread: awaiting the returned function lets
 * other requests in once this one has held the thread for `ms`, and costs nothing before that.
 */
export function takeTurns(ms = 15): () => Promise<void> {
  let since = Date.now();
  return async () => {
    if (Date.now() - since < ms) return;
    await new Promise<void>(resolve => setImmediate(resolve));
    since = Date.now();
  };
}
