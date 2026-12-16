let stylesPromise = null;

/** Loads the module stylesheet once; a failed load is retried on the next call. */
export function ensureActivityIdeasStyles() {
  stylesPromise ||= import('../styles/activity-ideas.css').catch((error) => {
    stylesPromise = null;
    console.warn('[activity-ideas] stylesheet failed', error);
  });
  return stylesPromise;
}
