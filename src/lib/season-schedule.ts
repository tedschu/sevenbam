// Null tells the screen to offer a retry. An empty result means the read succeeded.
export function loadSeasonSchedule<Sessions, Pool, Shared>(
  sessions: Promise<Sessions>,
  pool: Promise<Pool>,
  shared: Promise<Shared>,
) {
  return Promise.all([sessions, pool.catch(() => null), shared.catch(() => null)]);
}
