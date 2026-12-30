// Only loaders whose reads are exclusive to that load may opt in with
// `cancellableLoad`. Other loaders share caches or tolerate partial failures,
// so leaving releases navigation without aborting their shared work.
let invalidations = 0;
export function noteRouteLoadInvalidation() { invalidations += 1; }

export function createRouteLoadControl(inflight) {
  const loads = new WeakMap();
  let active = null;

  function start(screen, context) {
    const controller = screen.cancellableLoad === true && typeof AbortController === 'function'
      ? new AbortController() : null;
    const load = { controller, detached: false, cache: context.state?.screenDataCache, generation: invalidations };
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

  // A load kept after navigation must not serve data from before an invalidation.
  function discardInvalidated(key, cache) {
    const pending = inflight.get(key);
    const load = pending && loads.get(pending);
    if (load?.detached && (load.cache !== cache || load.generation !== invalidations)) drop(key, pending);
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

  function fail(key, pending) {
    // A retry must not spend another full deadline waiting on an expired load.
    if (!cancel(key, pending)) drop(key, pending);
  }

  function leave(nextRoute) {
    if (!active || nextRoute === active.route) return false;
    if (!cancel(active.key, active.pending)) {
      const load = loads.get(active.pending);
      if (load) load.detached = true;
    }
    active.release(new Error('route_load_cancelled'));
    active = null;
    return true;
  }

  function clear() {
    for (const [key, pending] of inflight) cancel(key, pending);
  }

  return { start, wait, fail, leave, clear, discardInvalidated };
}
