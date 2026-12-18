/**
 * How much memory the server process holds, for `GET /health/details`. The event loop's own numbers are in
 * eventLoopMonitor.ts. Kept free of imports from the rest of the server so a test can run it without a database.
 */
export interface MemoryReport {
  rssMb: number;
  heapUsedMb: number;
  heapTotalMb: number;
  externalMb: number;
}

const toMb = (bytes: number): number => Math.round((bytes / 1048576) * 10) / 10;

export function memoryReport(usage: NodeJS.MemoryUsage = process.memoryUsage()): MemoryReport {
  return {
    rssMb: toMb(usage.rss),
    heapUsedMb: toMb(usage.heapUsed),
    heapTotalMb: toMb(usage.heapTotal),
    externalMb: toMb(usage.external),
  };
}
