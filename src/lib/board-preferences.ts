const BOARD_PREF_NAMESPACE = "wb.board" as const;

function preferenceKey(boardSlug: string, prefName: string): string {
  return `${BOARD_PREF_NAMESPACE}.${boardSlug}.${prefName}`;
}

function readPreference<T>(
  boardSlug: string,
  prefName: string,
  validator: (raw: string | null) => T | null,
): T | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return validator(window.localStorage.getItem(preferenceKey(boardSlug, prefName)));
  } catch {
    return null;
  }
}

function writePreference(boardSlug: string, prefName: string, value: string): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(preferenceKey(boardSlug, prefName), value);
  } catch {
    // Persistence is a progressive enhancement.
  }
}

export type ArchiveMode = "on" | "off";
export const ARCHIVE_MODE_DEFAULT: ArchiveMode = "off";

const isArchiveMode = (raw: string | null): ArchiveMode | null =>
  raw === "on" || raw === "off" ? raw : null;

export function readArchiveMode(boardSlug: string): ArchiveMode | null {
  return readPreference(boardSlug, "archiveMode", isArchiveMode);
}

export function writeArchiveMode(boardSlug: string, value: ArchiveMode): void {
  writePreference(boardSlug, "archiveMode", value);
}

export type ViewMode = "board" | "list";
export const VIEW_MODE_DEFAULT: ViewMode = "board";

const isViewMode = (raw: string | null): ViewMode | null =>
  raw === "board" || raw === "list" ? raw : null;

export function readViewMode(boardSlug: string): ViewMode | null {
  return readPreference(boardSlug, "viewMode", isViewMode);
}

export function writeViewMode(boardSlug: string, value: ViewMode): void {
  writePreference(boardSlug, "viewMode", value);
}

export const NOTES_OPEN_DEFAULT = false;

const isNotesOpen = (raw: string | null): boolean | null => {
  if (raw === "true") {
    return true;
  }

  if (raw === "false") {
    return false;
  }

  return null;
};

export function readNotesOpen(boardSlug: string): boolean | null {
  return readPreference(boardSlug, "notesOpen", isNotesOpen);
}

export function writeNotesOpen(boardSlug: string, value: boolean): void {
  writePreference(boardSlug, "notesOpen", String(value));
}

const DASHBOARD_PREF_NAMESPACE = "wb.dashboard" as const;
const DASHBOARD_SECTION_ORDER_KEY = `${DASHBOARD_PREF_NAMESPACE}.section-order`;

export type DashboardSectionId =
  | "focus"
  | "snapshot"
  | "in-progress-personal"
  | "in-progress-work"
  | "overdue-due-soon"
  | "this-week"
  | "recently-completed"
  | "needs-attention"
  | "board-health"
  | "active-tokens";
export const DASHBOARD_SECTION_ORDER_DEFAULT: DashboardSectionId[] = [
  "focus",
  "snapshot",
  "overdue-due-soon",
  "in-progress-personal",
  "in-progress-work",
  "this-week",
  "recently-completed",
  "needs-attention",
  "board-health",
  "active-tokens",
];

const isDashboardSectionId = (value: unknown): value is DashboardSectionId =>
  value === "focus" ||
  value === "snapshot" ||
  value === "in-progress-personal" ||
  value === "in-progress-work" ||
  value === "overdue-due-soon" ||
  value === "this-week" ||
  value === "recently-completed" ||
  value === "needs-attention" ||
  value === "board-health" ||
  value === "active-tokens";

export function readDashboardSectionOrder(): DashboardSectionId[] | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(DASHBOARD_SECTION_ORDER_KEY);
    if (!raw) {
      return null;
    }

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return null;
    }

    const upgraded = parsed.flatMap((id: unknown) =>
      id === "in-progress" ? ["in-progress-personal", "in-progress-work"] : [id],
    );
    if (!upgraded.includes("focus")) upgraded.unshift("focus");
    const unique = Array.from(new Set(upgraded.filter(isDashboardSectionId)));
    return unique.length === DASHBOARD_SECTION_ORDER_DEFAULT.length ? unique : null;
  } catch {
    return null;
  }
}

export type DashboardSectionColumns = {
  left: DashboardSectionId[];
  right: DashboardSectionId[];
};
export type DashboardSectionColumn = keyof DashboardSectionColumns;
const DASHBOARD_SECTION_COLUMNS_KEY = `${DASHBOARD_PREF_NAMESPACE}.section-columns`;

function dealDashboardSections(order: DashboardSectionId[]): DashboardSectionColumns {
  return {
    left: order.filter((_, index) => index % 2 === 0),
    right: order.filter((_, index) => index % 2 === 1),
  };
}

export const DASHBOARD_SECTION_COLUMNS_DEFAULT = dealDashboardSections(DASHBOARD_SECTION_ORDER_DEFAULT);

function normalizeDashboardColumns(value: unknown): DashboardSectionColumns | null {
  if (typeof value !== "object" || value === null ||
      !("left" in value) || !("right" in value) ||
      !Array.isArray(value.left) || !Array.isArray(value.right)) return null;

  const seen = new Set<DashboardSectionId>();
  function unique(ids: unknown[]): DashboardSectionId[] {
    return ids.filter((id): id is DashboardSectionId => {
      if (!isDashboardSectionId(id) || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }
  const columns = { left: unique(value.left), right: unique(value.right) };
  for (const id of DASHBOARD_SECTION_ORDER_DEFAULT) {
    if (!seen.has(id)) {
      columns[columns.left.length <= columns.right.length ? "left" : "right"].push(id);
    }
  }
  return columns;
}

export function readDashboardSectionColumns(): DashboardSectionColumns {
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(DASHBOARD_SECTION_COLUMNS_KEY);
      const columns = normalizeDashboardColumns(raw === null ? null : JSON.parse(raw));
      if (columns) return columns;
    } catch {
      // Fall back to the legacy order when storage or JSON is unavailable.
    }
  }
  return dealDashboardSections(readDashboardSectionOrder() ?? DASHBOARD_SECTION_ORDER_DEFAULT);
}

export function writeDashboardSectionColumns(columns: DashboardSectionColumns): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DASHBOARD_SECTION_COLUMNS_KEY, JSON.stringify(columns));
  } catch {
    // Persistence is a progressive enhancement.
  }
}

/** Index is the final position in the destination, after removing the moving card. */
export function moveDashboardSection(
  columns: DashboardSectionColumns,
  id: DashboardSectionId,
  column: DashboardSectionColumn,
  index: number,
): DashboardSectionColumns {
  const next = {
    left: columns.left.filter((item) => item !== id),
    right: columns.right.filter((item) => item !== id),
  };
  next[column].splice(Math.max(0, Math.min(index, next[column].length)), 0, id);
  if (next.left.every((item, i) => item === columns.left[i]) &&
      next.right.every((item, i) => item === columns.right[i]) &&
      next.left.length === columns.left.length && next.right.length === columns.right.length) return columns;
  return next;
}
