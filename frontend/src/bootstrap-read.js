// Only for idempotent PostgREST bootstrap reads. A request can stay pending
// for minutes at the gateway. Cancel it before one fresh attempt, within the
// existing bootstrap budget. Never replay sign-in, writes or server errors.
export async function bootstrapRead(build, attemptMs = 7500) {
  for (let attempt = 0; ; attempt++) {
    const query = build();
    if (typeof query.abortSignal !== 'function') return query;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), attemptMs);
    try {
      // PostgREST normally resolves an abort as { error } instead of rejecting.
      const result = await query.abortSignal(controller.signal);
      if (!controller.signal.aborted) return result;
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      clearTimeout(timer);
    }
    if (attempt) throw new Error('route_load_timeout');
  }
}
