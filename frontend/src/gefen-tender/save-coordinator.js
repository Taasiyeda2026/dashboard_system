/**
 * Serialize RPC saves per record. Callers keep their DOM/draft while a request is
 * pending; the revision is read only when that record's queued request starts.
 * No direct-table fallback: the server's revision and access checks stay authoritative.
 */
export function createSaveCoordinator({ write, onState = () => {} }) {
  const pending = new Map();
  const drafts = new Map();
  const conflicts = new Set();
  const persisted = new Map();

  function save(row, payload, mode = 'save_payload') {
    const snapshot = structuredClone(payload);
    drafts.set(row.id, snapshot);
    onState(row.id, 'saving');
    const previous = pending.get(row.id) || Promise.resolve();
    const operation = previous.catch(() => {}).then(async () => {
      if (conflicts.has(row.id)) {
        const error = new Error('revision_conflict');
        error.code = '40001';
        throw error;
      }
      // Unchanged full-payload writes should not create meaningless revisions/history.
      if (mode === 'save_payload' && JSON.stringify(snapshot) === persisted.get(row.id)) {
        if (drafts.get(row.id) === snapshot) drafts.delete(row.id);
        onState(row.id, 'saved', row.updated_at);
        return row;
      }
      try {
        const updated = await write({
          p_id: row.id,
          p_expected_revision: row.revision,
          p_payload: snapshot,
          p_mode: mode
        });
        if (!updated || updated.id !== row.id || !Number.isFinite(Number(updated.revision))) {
          throw new Error('invalid_save_response');
        }
        Object.assign(row, updated);
        persisted.set(row.id, JSON.stringify(updated.payload));
        // An older response cannot clear a newer draft.
        if (drafts.get(row.id) === snapshot) drafts.delete(row.id);
        onState(row.id, drafts.has(row.id) ? 'dirty' : 'saved', updated.updated_at);
        return updated;
      } catch (error) {
        const conflict = error.code === '40001' || /revision_conflict/.test(error.message || '');
        if (conflict) conflicts.add(row.id);
        onState(row.id, conflict ? 'conflict' : 'error', error);
        throw error;
      }
    });
    pending.set(row.id, operation);
    // Attach both handlers immediately so timer-driven saves never leak a rejection.
    operation.then(() => {
      if (pending.get(row.id) === operation) pending.delete(row.id);
    }, () => {
      if (pending.get(row.id) === operation) pending.delete(row.id);
    });
    return operation;
  }

  return {
    save,
    register(row) { persisted.set(row.id, JSON.stringify(row.payload)); },
    baseline: (id) => persisted.has(id) ? JSON.parse(persisted.get(id)) : null,
    hasPending: () => pending.size > 0,
    draft: (id) => drafts.has(id) ? structuredClone(drafts.get(id)) : null,
    hasConflict: (id) => conflicts.has(id),
    async flush() {
      const result = await Promise.allSettled([...pending.values()]);
      return result.every((entry) => entry.status === 'fulfilled');
    },
    // Only call after the user has compared the remote record with their draft.
    resolveConflict(id) { conflicts.delete(id); }
  };
}

/** Preserve unknown and non-visible record fields when editing structured tables. */
export function mergeEditedRecords(existing, edited) {
  const originals = Array.isArray(existing) ? existing : [];
  const byId = new Map(edited.map((item) => [item.id, item]));
  return [
    ...originals.map((item) => byId.has(item.id) ? { ...item, ...byId.get(item.id) } : item),
    ...edited.filter((item) => !originals.some((original) => original.id === item.id))
  ];
}

/**
 * Only merge non-overlapping top-level areas on a revision conflict. Arrays are
 * atomic: never try to guess how two people's reorders/deletions should combine.
 */
export function compareDraft(base = {}, local = {}, remote = {}) {
  const merged = structuredClone(remote);
  const conflicts = [];
  for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
    if (JSON.stringify(base[key]) === JSON.stringify(local[key])) continue;
    if (JSON.stringify(base[key]) !== JSON.stringify(remote[key])
      && JSON.stringify(local[key]) !== JSON.stringify(remote[key])) {
      conflicts.push({ key, previous: base[key], local: local[key], remote: remote[key] });
    } else if (Object.hasOwn(local, key)) {
      merged[key] = structuredClone(local[key]);
    } else {
      delete merged[key];
    }
  }
  return { merged, conflicts };
}
