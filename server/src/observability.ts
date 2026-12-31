export interface PoolMetricsSource {
  totalCount: number;
  idleCount: number;
  waitingCount: number;
}

export interface MemoryMetrics {
  rss: number;
  heapUsed: number;
  heapTotal: number;
  external: number;
}

export interface ObservabilitySnapshot {
  uptimeSeconds: number;
  memory: MemoryMetrics;
  databasePool: {
    total: number;
    idle: number;
    waiting: number;
    checkedOut: number;
  };
}

export function createObservabilitySnapshot(
  pool: PoolMetricsSource | null,
  uptimeSeconds: number,
  memory: MemoryMetrics,
): ObservabilitySnapshot {
  const total = pool?.totalCount ?? 0;
  const idle = pool?.idleCount ?? 0;
  return {
    uptimeSeconds: Math.max(0, Math.floor(uptimeSeconds)),
    memory: {
      rss: Math.max(0, memory.rss),
      heapUsed: Math.max(0, memory.heapUsed),
      heapTotal: Math.max(0, memory.heapTotal),
      external: Math.max(0, memory.external),
    },
    databasePool: {
      total,
      idle,
      waiting: pool?.waitingCount ?? 0,
      checkedOut: Math.max(0, total - idle),
    },
  };
}

export function isPoolUnderPressure(
  pool: PoolMetricsSource,
  maxConnections: number,
): boolean {
  return pool.waitingCount > 0 || pool.totalCount >= maxConnections;
}
