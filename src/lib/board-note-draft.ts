const NOTE_DRAFT_PREFIX = "wb.note-draft.";
export const NOTE_DRAFTS_CLEARED_EVENT = "wb:note-drafts-cleared";

export type BoardNoteDraft = { draft: string; base: string; owner: string };

export function readNoteDraft(boardId: string): BoardNoteDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(`${NOTE_DRAFT_PREFIX}${boardId}`);
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null ||
      !("draft" in value) || typeof value.draft !== "string" ||
      !("base" in value) || typeof value.base !== "string" ||
      !("owner" in value) || typeof value.owner !== "string") return null;
    return { draft: value.draft, base: value.base, owner: value.owner };
  } catch {
    return null;
  }
}

export function writeNoteDraft(boardId: string, value: BoardNoteDraft): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${NOTE_DRAFT_PREFIX}${boardId}`, JSON.stringify(value));
  } catch {
    // Device recovery is a progressive enhancement.
  }
}

export function removeNoteDraft(boardId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(`${NOTE_DRAFT_PREFIX}${boardId}`);
  } catch {
    // Storage can be unavailable or full.
  }
}

// Successful sign-out/deletion also stops mounted editors from recreating copies
// during navigation cleanup or when a pending request finishes.
export function clearNoteDrafts(boardId?: string): void {
  if (typeof window === "undefined") return;
  try {
    const storage = window.localStorage;
    for (let index = storage.length - 1; index >= 0; index--) {
      const key = storage.key(index);
      if (key?.startsWith(NOTE_DRAFT_PREFIX) &&
        (boardId === undefined || key === `${NOTE_DRAFT_PREFIX}${boardId}`)) storage.removeItem(key);
    }
  } catch {
    // Sign-out and deletion must still finish if storage is unavailable.
  }
  window.dispatchEvent(new CustomEvent(NOTE_DRAFTS_CLEARED_EVENT, { detail: boardId ?? null }));
}

// Shell effects run before editors read device copies in their queued microtasks.
export function purgeNoteDrafts(owner: string): void {
  if (typeof window === "undefined") return;
  try {
    const storage = window.localStorage;
    for (let index = storage.length - 1; index >= 0; index--) {
      const key = storage.key(index);
      if (!key?.startsWith(NOTE_DRAFT_PREFIX)) continue;
      const copy = readNoteDraft(key.slice(NOTE_DRAFT_PREFIX.length));
      if (copy?.owner !== owner) storage.removeItem(key);
    }
  } catch {
    // Device recovery must not prevent the shell from mounting.
  }
}
