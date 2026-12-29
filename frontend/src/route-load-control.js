// Only loaders whose reads are exclusive to that load may opt in with
// `cancellableLoad`. Other loaders share caches or tolerate partial failures,
// so their work is kept and joined by a retry instead of being started twice.
let invalidations = 0;
export function noteRouteLoadInvalidation() { invalidations += 1; }

export function createRouteLoadControl(inflight) {
  const loads = new WeakMap();
  let active = null;

  function start(screen, context) {
    const controller = screen.cancellableLoad === true && typeof AbortController === 'function'
      ? new AbortController() : null;
    const load = { controller, timeouts: 0, cache: context.state?.screenDataCache, generation: invalidations };
    let promise = screen.load(controller ? { ...context, signal: controller.signal } : context);
    if (controller) {
      promise = Promise.resolve(promise).then((data) => {
        // Some readers turn a failed read into an empty payload.
        if (controller.signal.aborted) throw new Error('route_load_cancelled');
        return data;
      });
    }
    return { promise, track: (tracked) => { loads.set(tracked, load); return tracked; } };
  }

  function drop(key, pending) {
    if (pending && inflight.get(key) === pending) inflight.delete(key);
  }

  function cancel(key, pending) {
    const load = pending && loads.get(pending);
    if (!load?.controller) return false;
    drop(key, pending);
    load.controller.abort();
    return true;
  }

  // A load kept after a timeout must not serve data from before an invalidation.
  function discardInvalidated(key, cache) {
    const pending = inflight.get(key);
    const load = pending && loads.get(pending);
    if (load?.timeouts && (load.cache !== cache || load.generation !== invalidations)) drop(key, pending);
  }

  function wait(key, route, request, pending) {
    let release;
    const released = new Promise((_, reject) => { release = reject; });
    const current = { key, route, pending, release };
    active = current;
    return Promise.race([request, released]).finally(() => {
      if (active === current) active = null;
    });
  }

  function fail(key, pending, error) {
    if (cancel(key, pending)) return;
    const load = pending && loads.get(pending);
    if (load && error?.message === 'route_load_timeout' && load.timeouts++ === 0) return;
    drop(key, pending);
  }

  function leave(nextRoute) {
    if (!active || nextRoute === active.route) return false;
    if (!cancel(active.key, active.pending)) return false;
    active.release(new Error('route_load_cancelled'));
    active = null;
    return true;
  }

  function clear() {
    for (const [key, pending] of inflight) cancel(key, pending);
  }

  return { start, wait, fail, leave, clear, discardInvalidated };
}
