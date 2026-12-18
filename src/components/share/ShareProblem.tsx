export function ShareProblem({ error }: { error: Error | null }) {
  return error ? <p role="alert" className="mt-3 text-sm text-red-500">{error.message}</p> : null;
}
