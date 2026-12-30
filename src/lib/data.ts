import {
  ApiTokenScope,
  Prisma,
  ItemPriority as PrismaItemPriority,
  RecurrencePattern as PrismaRecurrencePattern,
  TaskStatus as PrismaTaskStatus,
  ThemePreference as PrismaThemePreference,
} from "@/generated/prisma/client";
import { hash } from "bcryptjs";
import { addDays, subDays } from "date-fns";
import { createHash, randomBytes, randomUUID } from "node:crypto";

import { prisma } from "@/lib/db";
import { startOfDayInTimeZone } from "@/lib/time-zone";
import { expandDemoSeed } from "@/lib/demo-data";
import {
  MAX_ATTACHMENTS_PER_TASK,
  MAX_CHECKLIST_ITEMS_PER_TASK,
  MAX_LABELS_PER_TASK,
  starterBoard,
  slugify,
  themePreferenceDbMap,
  themePreferenceUiMap,
  type BoardGroup,
  type ItemPriority,
  type RecurrencePattern,
  type TaskStatus,
  type ThemePreference,
} from "@/lib/domain";
import { removeStorageObject } from "@/lib/storage";
import type {
  AttachmentRecordInput,
  ChecklistCreateInput,
  ChecklistUpdateInput,
  CreateBoardInput,
  LabelCreateInput,
  ProfileInput,
  SubtaskCreateInput,
  SubtaskReorderInput,
  SubtaskUpdateInput,
  TaskInput,
  TaskFieldsInput,
  TaskReorderInput,
  UpdateBoardInput,
} from "@/lib/validators";

import { MAX_TASKS_PER_BOARD } from "@/lib/validators";
export { MAX_TASKS_PER_BOARD } from "@/lib/validators";

/** Generous abuse caps to prevent runaway data creation (not product limits - adjust freely). */
export const MAX_BOARDS_PER_USER = 100;

const MILLISECONDS_PER_DAY = 86_400_000;

type UtcCalendarOffset = {
  days?: number;
  months?: number;
  years?: number;
};

const taskInclude = {
  attachments: {
    orderBy: {
      createdAt: "asc" as const,
    },
  },
  checklist: {
    orderBy: {
      sortOrder: "asc" as const,
    },
  },
  labels: {
    orderBy: {
      sortOrder: "asc" as const,
    },
  },
  subtasks: {
    orderBy: {
      sortOrder: "asc" as const,
    },
  },
} satisfies Prisma.TaskInclude;

type DbTask = Prisma.TaskGetPayload<{ include: typeof taskInclude }>;

const invitationListSelect = {
  id: true,
  email: true,
  expiresAt: true,
  acceptedAt: true,
  revokedAt: true,
  createdAt: true,
  invitedBy: {
    select: {
      email: true,
      name: true,
    },
  },
  acceptedBy: {
    select: {
      email: true,
      name: true,
    },
  },
} satisfies Prisma.InvitationSelect;

type DbInvitationListItem = Prisma.InvitationGetPayload<{ select: typeof invitationListSelect }>;

const apiTokenListSelect = {
  id: true,
  label: true,
  prefix: true,
  scopes: true,
  lastUsedAt: true,
  revokedAt: true,
  expiresAt: true,
  createdAt: true,
  createdBy: {
    select: {
      email: true,
      name: true,
    },
  },
} satisfies Prisma.ApiTokenSelect;

type DbApiTokenListItem = Prisma.ApiTokenGetPayload<{ select: typeof apiTokenListSelect }>;

export type BoardNavItem = {
  slug: string;
  name: string;
  iconKey: string;
  accentColor?: string | null;
};

export type BoardSummary = {
  slug: string;
  name: string;
  description: string | null;
  iconKey: string;
  totalTasks: number;
};

export type SerializedSubtask = {
  id: string;
  title: string;
  isComplete: boolean;
  sortOrder: number;
  priority: ItemPriority;
};

export type SerializedLabel = {
  id: string;
  text: string;
  color: string;
  sortOrder: number;
};

export type SerializedChecklistItem = {
  id: string;
  text: string;
  isComplete: boolean;
  sortOrder: number;
};

export type SerializedAttachment = {
  id: string;
  fileName: string;
  contentType: string;
  size: number;
  createdAt: string;
};

export type SerializedTask = {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  sortOrder: number;
  priority: ItemPriority;
  dueDate: string | null;
  completedAt: string | null;
  archivedAt: string | null;
  recurrence: RecurrencePattern;
  subtasks: SerializedSubtask[];
  labels?: SerializedLabel[];
  checklist?: SerializedChecklistItem[];
  attachments?: SerializedAttachment[];
};

export type BoardSnapshot = {
  dashboardGroup?: BoardGroup;
  id: string;
  slug: string;
  name: string;
  description: string | null;
  accentColor?: string | null;
  iconKey: string;
  noteContent: string;
  tasks: SerializedTask[];
};

export type DashboardSubtaskSummary = {
  id: string;
  title: string;
  isComplete: boolean;
};

export type DashboardTaskSummary = {
  focused: boolean;
  boardGroup?: BoardGroup;
  id: string;
  title: string;
  status: TaskStatus;
  priority: ItemPriority;
  dueDate: string | null;
  boardSlug: string;
  boardName: string;
  boardIconKey: string;
  boardAccentColor: string | null;
  completedAt: string | null;
  updatedAt: string;
  createdAt: string;
  subtasks: DashboardSubtaskSummary[];
};

export type DashboardSnapshot = {
  today: string;
  boardBreakdown: Array<{
    slug: string;
    name: string;
    iconKey: string;
    accentColor?: string | null;
    totalTasks: number;
    percentage: number;
  }>;
  boardHealth: Array<{
    slug: string;
    name: string;
    iconKey: string;
    accentColor: string | null;
    openCount: number;
    overdueCount: number;
  }>;
  activeTokens: Array<{
    id: string;
    label: string;
    scopes: ApiTokenScope[];
    lastUsedAt: string | null;
    expiresAt: string | null;
    createdAt: string;
  }>;
  completionRate: number;
  doneCount: number;
  activeTaskCount: number;
  inProgressCount: number;
  closedLastSevenDays: number;
  totalTaskCount: number;
  inProgressTasks: DashboardTaskSummary[];
  focusTasks: DashboardTaskSummary[];
  focusDoneTodayTasks: DashboardTaskSummary[];
  overdueCount: number;
  dueTodayCount: number;
  dueSoonCount: number;
  weekDayCounts: number[];
  overdueTasks: DashboardTaskSummary[];
  upcomingTasks: DashboardTaskSummary[];
  recentlyCompletedTasks: DashboardTaskSummary[];
  staleTasks: DashboardTaskSummary[];
  dueTodayTasks: DashboardTaskSummary[];
  dueSoonTasks: DashboardTaskSummary[];
};

export type InvitationStatus = "ACCEPTED" | "EXPIRED" | "PENDING" | "REVOKED";

export type ApiTokenStatus = "ACTIVE" | "EXPIRED" | "REVOKED";

export type SerializedInvitation = {
  id: string;
  email: string;
  status: InvitationStatus;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  invitedBy: {
    email: string;
    name: string;
  };
  acceptedBy: {
    email: string;
    name: string;
  } | null;
};

export type SerializedApiToken = {
  id: string;
  label: string;
  prefix: string;
  scopes: ApiTokenScope[];
  status: ApiTokenStatus;
  lastUsedAt: string | null;
  revokedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  createdBy: {
    email: string;
    name: string;
  };
};

class InvitationAcceptanceConflictError extends Error {
  constructor() {
    super("Invitation could not be accepted.");
    this.name = "InvitationAcceptanceConflictError";
  }
}

function serializeTask(task: DbTask): SerializedTask {
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    status: task.status,
    sortOrder: task.sortOrder,
    priority: task.priority as ItemPriority,
    dueDate: task.dueDate?.toISOString() ?? null,
    completedAt: task.completedAt?.toISOString() ?? null,
    archivedAt: task.archivedAt?.toISOString() ?? null,
    recurrence: task.recurrence as RecurrencePattern,
    subtasks: task.subtasks.map((subtask) => ({
      id: subtask.id,
      title: subtask.title,
      isComplete: subtask.isComplete,
      sortOrder: subtask.sortOrder,
      // Subtasks no longer carry a priority; the external contract still expects the field, so it is a constant.
      priority: "NONE",
    })),
    labels: task.labels.map((label) => ({
      id: label.id,
      text: label.text,
      color: label.color,
      sortOrder: label.sortOrder,
    })),
    checklist: task.checklist.map((item) => ({
      id: item.id,
      text: item.text,
      isComplete: item.isComplete,
      sortOrder: item.sortOrder,
    })),
    attachments: task.attachments.map((attachment) => ({
      id: attachment.id,
      fileName: attachment.fileName,
      contentType: attachment.contentType,
      size: attachment.size,
      createdAt: attachment.createdAt.toISOString(),
    })),
  };
}

function themePreferenceToUi(preference: PrismaThemePreference): ThemePreference {
  return themePreferenceUiMap[preference];
}

function themePreferenceToDb(preference: ThemePreference): PrismaThemePreference {
  return themePreferenceDbMap[preference] as PrismaThemePreference;
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function generateRawToken() {
  return randomBytes(32).toString("base64url");
}

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function invitationStatus(invitation: {
  acceptedAt: Date | null;
  expiresAt: Date;
  revokedAt: Date | null;
}): InvitationStatus {
  if (invitation.revokedAt) {
    return "REVOKED";
  }

  if (invitation.acceptedAt) {
    return "ACCEPTED";
  }

  if (invitation.expiresAt <= new Date()) {
    return "EXPIRED";
  }

  return "PENDING";
}

function serializeInvitation(invitation: DbInvitationListItem): SerializedInvitation {
  return {
    id: invitation.id,
    email: invitation.email,
    status: invitationStatus(invitation),
    expiresAt: invitation.expiresAt.toISOString(),
    acceptedAt: invitation.acceptedAt?.toISOString() ?? null,
    revokedAt: invitation.revokedAt?.toISOString() ?? null,
    createdAt: invitation.createdAt.toISOString(),
    invitedBy: invitation.invitedBy,
    acceptedBy: invitation.acceptedBy,
  };
}

function apiTokenStatus(
  token: Pick<DbApiTokenListItem, "expiresAt" | "revokedAt">,
  now = new Date(),
): ApiTokenStatus {
  if (token.revokedAt) {
    return "REVOKED";
  }

  if (token.expiresAt && token.expiresAt <= now) {
    return "EXPIRED";
  }

  return "ACTIVE";
}

function serializeApiToken(token: DbApiTokenListItem): SerializedApiToken {
  return {
    id: token.id,
    label: token.label,
    prefix: token.prefix,
    scopes: token.scopes,
    status: apiTokenStatus(token),
    lastUsedAt: token.lastUsedAt?.toISOString() ?? null,
    revokedAt: token.revokedAt?.toISOString() ?? null,
    expiresAt: token.expiresAt?.toISOString() ?? null,
    createdAt: token.createdAt.toISOString(),
    createdBy: token.createdBy,
  };
}

async function findBoardForUser(userId: string, slug: string) {
  return prisma.board.findFirst({
    where: {
      slug,
      userId,
    },
  });
}

type DbClient = Omit<
  Prisma.TransactionClient,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends"
>;

async function nextSortOrderForStatus(
  db: DbClient,
  boardId: string,
  status: PrismaTaskStatus,
) {
  const current = await db.task.findFirst({
    where: {
      boardId,
      status,
    },
    orderBy: {
      sortOrder: "desc",
    },
    select: {
      sortOrder: true,
    },
  });

  return (current?.sortOrder ?? -1) + 1;
}

function addUtcCalendarTime(
  base: Date,
  { days = 0, months = 0, years = 0 }: UtcCalendarOffset,
): Date {
  return new Date(
    Date.UTC(
      base.getUTCFullYear() + years,
      base.getUTCMonth() + months,
      base.getUTCDate() + days,
      base.getUTCHours(),
      base.getUTCMinutes(),
      base.getUTCSeconds(),
      base.getUTCMilliseconds(),
    ),
  );
}

const SERIALIZATION_FAILURE_CODE = "P2034";
const MAX_TRANSACTION_ATTEMPTS = 3;

export function isSerializationFailure(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === SERIALIZATION_FAILURE_CODE
  );
}

export async function withSerializationRetry<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt < MAX_TRANSACTION_ATTEMPTS && isSerializationFailure(error)) {
        continue;
      }
      throw error;
    }
  }
}

export function advanceDueDate(base: Date, recurrence: PrismaRecurrencePattern): Date {
  switch (recurrence) {
    case PrismaRecurrencePattern.DAILY:
      return addUtcCalendarTime(base, { days: 1 });
    case PrismaRecurrencePattern.WEEKLY:
      return addUtcCalendarTime(base, { days: 7 });
    case PrismaRecurrencePattern.BI_WEEKLY:
      return addUtcCalendarTime(base, { days: 14 });
    case PrismaRecurrencePattern.MONTHLY:
      return addUtcCalendarTime(base, { months: 1 });
    case PrismaRecurrencePattern.SEMI_ANNUALLY:
      return addUtcCalendarTime(base, { months: 6 });
    case PrismaRecurrencePattern.ANNUALLY:
      return addUtcCalendarTime(base, { years: 1 });
    default:
      return base;
  }
}

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export async function rolloverDueRecurringTasks(referenceDate: Date = new Date()) {
  const today = startOfUtcDay(referenceDate);

  return prisma.$transaction(async (tx) => {
    const candidates = await tx.task.findMany({
      where: {
        dueDate: { not: null },
        recurrence: { not: PrismaRecurrencePattern.NONE },
      },
      select: {
        boardId: true,
        dueDate: true,
        id: true,
        recurrence: true,
        sortOrder: true,
        status: true,
      },
    });

    const due = candidates.filter(
      (task) => task.dueDate !== null && advanceDueDate(task.dueDate, task.recurrence) <= today,
    );

    const rolledOverTaskIds: string[] = [];
    const skippedTaskIds: string[] = [];

    for (const task of due) {
      const sortOrder =
        task.status === PrismaTaskStatus.IN_PROGRESS
          ? task.sortOrder
          : await nextSortOrderForStatus(tx, task.boardId, PrismaTaskStatus.IN_PROGRESS);

      const updated = await tx.task.updateMany({
        data: {
          archivedAt: null,
          completedAt: null,
          dueDate: today,
          focusedAt: null,
          focusSortOrder: null,
          sortOrder,
          status: PrismaTaskStatus.IN_PROGRESS,
          visibleAt: null,
        },
        where: { id: task.id },
      });

      if (updated.count !== 1) {
        skippedTaskIds.push(task.id);
        continue;
      }

      await tx.subtask.updateMany({
        data: { isComplete: false },
        where: { taskId: task.id },
      });

      rolledOverTaskIds.push(task.id);
    }

    return { rolledOverTaskIds, skippedTaskIds };
  });
}

export async function startDueTasks(referenceDate: Date = new Date()) {
  const today = startOfUtcDay(referenceDate);

  return prisma.$transaction(async (tx) => {
    const unhandledDue: Prisma.TaskWhereInput = {
      dueDate: { lte: today },
      OR: [
        { autoStartedDueDate: null },
        { NOT: { autoStartedDueDate: { equals: tx.task.fields.dueDate } } },
      ],
    };
    const tasks = await tx.task.findMany({
      where: {
        AND: [unhandledDue, visibleTasksWhere(referenceDate)],
        status: { in: [PrismaTaskStatus.ICE_BOX, PrismaTaskStatus.ON_DECK] },
      },
      orderBy: [{ boardId: "asc" }, { sortOrder: "asc" }, { id: "asc" }],
    });
    const startedTaskIds: string[] = [];

    for (const task of tasks) {
      await tx.task.update({
        where: { id: task.id },
        data: {
          status: PrismaTaskStatus.IN_PROGRESS,
          sortOrder: await nextSortOrderForStatus(tx, task.boardId, PrismaTaskStatus.IN_PROGRESS),
          autoStartedDueDate: task.dueDate,
        },
      });
      startedTaskIds.push(task.id);
    }

    const inProgressTasks = await tx.task.findMany({
      where: { AND: [unhandledDue], status: PrismaTaskStatus.IN_PROGRESS },
    });
    for (const task of inProgressTasks) {
      await tx.task.update({
        where: { id: task.id },
        data: { autoStartedDueDate: task.dueDate, updatedAt: task.updatedAt },
      });
    }

    return { startedTaskIds };
  });
}

// Omit focusedAt entirely when a write keeps the current focus selection.
function focusForStatus(status: TaskStatus, existing?: { status: TaskStatus; completedAt: Date | null }) {
  if (!existing || status === existing.status) return {};
  if (
    status === "ICE_BOX" || status === "ON_DECK" || status === "ARCHIVED" ||
    (status === "IN_PROGRESS" && existing.status === "DONE" &&
      (existing.completedAt === null || Date.now() - existing.completedAt.getTime() >= MILLISECONDS_PER_DAY))
  ) {
    return { focusedAt: null, focusSortOrder: null };
  }
  return {};
}

function statusDates(status: TaskStatus, existing?: { completedAt: Date | null; archivedAt: Date | null }) {
  const now = new Date();

  if (status === "DONE") {
    return {
      completedAt: existing?.completedAt ?? now,
      archivedAt: null,
    };
  }

  if (status === "ARCHIVED") {
    return {
      completedAt: existing?.completedAt ?? null,
      archivedAt: existing?.archivedAt ?? now,
    };
  }

  return {
    completedAt: null,
    archivedAt: null,
  };
}

function parseDueDate(value: string | null) {
  return value ? new Date(`${value}T00:00:00.000Z`) : null;
}

function attachmentStoragePrefix(taskId: string) {
  return `tasks/${taskId}`;
}

function assertAttachmentStoragePath(taskId: string, storagePath: string) {
  if (!storagePath.startsWith(`${attachmentStoragePrefix(taskId)}/`)) {
    throw new Error("Attachment storage path is invalid.");
  }
}

function assertAttachmentLimit(count: number) {
  if (count >= MAX_ATTACHMENTS_PER_TASK) {
    throw new Error(`Tasks can include up to ${MAX_ATTACHMENTS_PER_TASK} attachments.`);
  }
}

export function buildAttachmentStoragePath(taskId: string) {
  return `${attachmentStoragePrefix(taskId)}/${randomUUID()}`;
}

export async function userExists(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true },
  });

  return Boolean(user);
}

export async function getShellSnapshot(userId: string) {
  const [user, boards] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        avatarLabel: true,
        timeZone: true,
        themePreference: true,
        role: true,
        demoExpiresAt: true,
      },
    }),
    prisma.board.findMany({
      where: { userId },
      orderBy: {
        sortOrder: "asc",
      },
      select: {
        slug: true,
        name: true,
        iconKey: true,
        accentColor: true,
      },
    }),
  ]);

  if (!user) {
    return null;
  }

  const { demoExpiresAt, ...shellUser } = user;

  return {
    user: {
      ...shellUser,
      themePreference: themePreferenceToUi(shellUser.themePreference),
      isDemo: demoExpiresAt !== null,
    },
    boards,
  };
}

function visibleTasksWhere(now: Date): Prisma.TaskWhereInput {
  return { OR: [{ visibleAt: null }, { visibleAt: { lte: now } }] };
}

export async function getBoardSummaries(userId: string): Promise<BoardSummary[]> {
  const now = new Date();
  const boards = await prisma.board.findMany({
    where: { userId },
    orderBy: {
      sortOrder: "asc",
    },
    select: {
      slug: true,
      name: true,
      description: true,
      iconKey: true,
      _count: {
        select: {
          tasks: { where: visibleTasksWhere(now) },
        },
      },
    },
  });

  return boards.map((board) => ({
    slug: board.slug,
    name: board.name,
    description: board.description,
    iconKey: board.iconKey,
    totalTasks: board._count.tasks,
  }));
}

export async function getDashboardSnapshot(userId: string): Promise<DashboardSnapshot> {
  const now = new Date();
  const [boards, tokens, user] = await Promise.all([
    prisma.board.findMany({
      where: { userId },
      orderBy: {
        sortOrder: "asc",
      },
      include: {
        tasks: {
          where: visibleTasksWhere(now),
          include: taskInclude,
        },
      },
    }),
    prisma.apiToken.findMany({
      where: {
        createdById: userId,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: {
        id: true,
        label: true,
        scopes: true,
        lastUsedAt: true,
        expiresAt: true,
        createdAt: true,
      },
    }),
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timeZone: true } }),
  ]);

  const allTasks = boards.flatMap((board) =>
    board.tasks.map((task) => ({
      ...task,
      boardGroup: board.dashboardGroup,
      boardSlug: board.slug,
      boardName: board.name,
      boardIconKey: board.iconKey,
      boardAccentColor: board.accentColor,
    })),
  );
  const activeStatuses: PrismaTaskStatus[] = ["DONE", "IN_PROGRESS", "ON_DECK"];
  const activeTasks = allTasks.filter((task) => activeStatuses.includes(task.status));
  const doneCount = allTasks.filter((task) => task.status === "DONE").length;
  const inProgressCount = allTasks.filter((task) => task.status === "IN_PROGRESS").length;
  const totalTaskCount = allTasks.length;
  const closedLastSevenDays = allTasks.filter(
    (task) => task.completedAt && task.completedAt >= subDays(new Date(), 7),
  ).length;

  // Express the profile calendar day on the same UTC-midnight basis as due dates.
  const today = startOfDayInTimeZone(now, user.timeZone);
  const sevenDaysFromNow = addUtcCalendarTime(today, { days: 7 });
  sevenDaysFromNow.setUTCHours(23, 59, 59, 999);
  const openStatuses: PrismaTaskStatus[] = ["IN_PROGRESS", "ON_DECK"];

  function summarize(task: (typeof allTasks)[number]): DashboardTaskSummary {
    return {
      id: task.id,
      focused: task.focusedAt !== null,
      title: task.title,
      status: task.status,
      priority: task.priority as ItemPriority,
      dueDate: task.dueDate?.toISOString() ?? null,
      boardGroup: task.boardGroup,
      boardSlug: task.boardSlug,
      boardName: task.boardName,
      boardIconKey: task.boardIconKey,
      boardAccentColor: task.boardAccentColor,
      completedAt: task.completedAt?.toISOString() ?? null,
      updatedAt: task.updatedAt.toISOString(),
      createdAt: task.createdAt.toISOString(),
      subtasks: task.subtasks.map((subtask) => ({
        id: subtask.id,
        title: subtask.title,
        isComplete: subtask.isComplete,
      })),
    };
  }

  const overdueTasks = allTasks
    .filter(
      (task) =>
        openStatuses.includes(task.status) &&
        task.dueDate !== null &&
        task.dueDate < today,
    )
    /* v8 ignore start */
    .sort((a, b) => (a.dueDate?.getTime() ?? 0) - (b.dueDate?.getTime() ?? 0))
    /* v8 ignore stop */
    .map(summarize);

  const upcomingTasks = allTasks
    .filter(
      (task) =>
        openStatuses.includes(task.status) &&
        task.dueDate !== null &&
        task.dueDate >= today &&
        task.dueDate <= sevenDaysFromNow,
    )
    /* v8 ignore start */
    .sort((a, b) => (a.dueDate?.getTime() ?? 0) - (b.dueDate?.getTime() ?? 0))
    /* v8 ignore stop */
    .map(summarize);

  const tomorrow = addUtcCalendarTime(today, { days: 1 });
  const threeDaysFromNow = addUtcCalendarTime(today, { days: 3 });
  threeDaysFromNow.setUTCHours(23, 59, 59, 999);

  const dueTodayTasks = allTasks
    .filter(
      (task) =>
        openStatuses.includes(task.status) &&
        task.dueDate !== null &&
        task.dueDate >= today &&
        task.dueDate < tomorrow,
    )
    /* v8 ignore start */
    .sort((a, b) => (a.dueDate?.getTime() ?? 0) - (b.dueDate?.getTime() ?? 0))
    /* v8 ignore stop */
    .map(summarize);

  const dueSoonTasks = allTasks
    .filter(
      (task) =>
        openStatuses.includes(task.status) &&
        task.dueDate !== null &&
        task.dueDate >= tomorrow &&
        task.dueDate <= threeDaysFromNow,
    )
    /* v8 ignore start */
    .sort((a, b) => (a.dueDate?.getTime() ?? 0) - (b.dueDate?.getTime() ?? 0))
    /* v8 ignore stop */
    .map(summarize);

  const weekDayCounts = Array.from({ length: 7 }, (_, index) => {
    const day = addUtcCalendarTime(today, { days: index });
    return upcomingTasks.filter((task) =>
      startOfUtcDay(new Date(task.dueDate!)).getTime() === day.getTime(),
    ).length;
  });

  const recentlyCompletedTasks = allTasks
    .filter(
      (task) =>
        task.status === "DONE" &&
        task.completedAt !== null &&
        task.completedAt >= subDays(new Date(), 7),
    )
    /* v8 ignore start */
    .sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0))
    /* v8 ignore stop */
    .slice(0, 6)
    .map(summarize);

  const staleTasks = allTasks
    .filter(
      (task) => openStatuses.includes(task.status) && task.updatedAt < subDays(new Date(), 14),
    )
    .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime())
    .slice(0, 6)
    .map(summarize);

  const inProgressTasks = allTasks
    .filter((task) => task.status === "IN_PROGRESS")
    .sort((a, b) => {
      const ao = a.dashboardSortOrder;
      const bo = b.dashboardSortOrder;

      if (ao === null && bo === null) {
        return a.createdAt.getTime() - b.createdAt.getTime();
      }
      if (ao === null) {
        return 1;
      }
      if (bo === null) {
        return -1;
      }
      if (ao !== bo) {
        return ao - bo;
      }
      return a.createdAt.getTime() - b.createdAt.getTime();
    })
    .map(summarize);

  const focusTasks = allTasks
    .filter((task) => task.status === "IN_PROGRESS" && task.focusedAt !== null)
    .sort((a, b) => (a.focusSortOrder ?? Infinity) - (b.focusSortOrder ?? Infinity) ||
      a.focusedAt!.getTime() - b.focusedAt!.getTime())
    .map(summarize);
  const focusDoneTodayTasks = allTasks
    .filter((task) => task.status === "DONE" && task.focusedAt !== null && task.completedAt !== null &&
      startOfDayInTimeZone(task.completedAt, user.timeZone).getTime() === today.getTime())
    .sort((a, b) => b.completedAt!.getTime() - a.completedAt!.getTime())
    .map(summarize);

  const activeTokens = tokens
    .sort((a, b) => (b.lastUsedAt?.getTime() ?? 0) - (a.lastUsedAt?.getTime() ?? 0))
    .slice(0, 6)
    .map((token) => ({
      id: token.id,
      label: token.label,
      scopes: token.scopes,
      lastUsedAt: token.lastUsedAt?.toISOString() ?? null,
      expiresAt: token.expiresAt?.toISOString() ?? null,
      createdAt: token.createdAt.toISOString(),
    }));

  return {
    today: today.toISOString().slice(0, 10),
    boardBreakdown: boards.map((board) => ({
      slug: board.slug,
      name: board.name,
      iconKey: board.iconKey,
      accentColor: board.accentColor,
      totalTasks: board.tasks.length,
      percentage: totalTaskCount === 0 ? 0 : Math.round((board.tasks.length / totalTaskCount) * 100),
    })),
    boardHealth: boards
      .map((board) => {
        const openCount = board.tasks.filter((task) => openStatuses.includes(task.status)).length;
        const overdueCount = board.tasks.filter(
          (task) =>
            openStatuses.includes(task.status) && task.dueDate !== null && task.dueDate < today,
        ).length;

        return {
          slug: board.slug,
          name: board.name,
          iconKey: board.iconKey,
          accentColor: board.accentColor,
          openCount,
          overdueCount,
        };
      })
      .filter((board) => board.openCount > 0)
      .sort((a, b) => b.overdueCount - a.overdueCount || b.openCount - a.openCount)
      .slice(0, 6),
    completionRate:
      activeTasks.length === 0 ? 0 : Math.round((doneCount / activeTasks.length) * 100),
    doneCount,
    activeTaskCount: activeTasks.length,
    inProgressCount,
    closedLastSevenDays,
    totalTaskCount,
    inProgressTasks,
    focusTasks,
    focusDoneTodayTasks,
    overdueCount: overdueTasks.length,
    dueTodayCount: dueTodayTasks.length,
    dueSoonCount: dueSoonTasks.length,
    weekDayCounts,
    overdueTasks: overdueTasks.slice(0, 6),
    upcomingTasks: upcomingTasks.slice(0, 6),
    dueTodayTasks: dueTodayTasks.slice(0, 6),
    dueSoonTasks: dueSoonTasks.slice(0, 6),
    recentlyCompletedTasks,
    staleTasks,
    activeTokens,
  };
}

export async function reorderDashboardInProgressForUser(userId: string, taskIds: string[]) {
  const uniqueIds = [...new Set(taskIds)];

  return withSerializationRetry(() => prisma.$transaction(
    async (tx) => {
      const tasks = await tx.task.findMany({
        where: {
          id: {
            in: uniqueIds,
          },
          status: PrismaTaskStatus.IN_PROGRESS,
          board: {
            userId,
          },
        },
        select: {
          id: true,
        },
      });

      if (tasks.length !== uniqueIds.length) {
        throw new Error("One or more tasks could not be found.");
      }

      for (let index = 0; index < uniqueIds.length; index += 1) {
        await tx.task.update({
          where: {
            id: uniqueIds[index],
            board: {
              userId,
            },
          },
          data: {
            dashboardSortOrder: index,
          },
        });
      }
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  ));
}

export async function reorderFocusForUser(userId: string, taskIds: string[]) {
  const uniqueIds = [...new Set(taskIds)];
  return withSerializationRetry(() => prisma.$transaction(async (tx) => {
    const tasks = await tx.task.findMany({
      where: {
        id: { in: uniqueIds },
        board: { userId },
        status: PrismaTaskStatus.IN_PROGRESS,
        focusedAt: { not: null },
      },
      select: { id: true, updatedAt: true },
    });
    if (tasks.length !== uniqueIds.length) {
      throw new Error("One or more focused tasks could not be found.");
    }
    for (const [index, id] of uniqueIds.entries()) {
      await tx.task.update({
        where: { id, board: { userId } },
        data: { focusSortOrder: index, updatedAt: tasks.find((task) => task.id === id)!.updatedAt },
      });
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
}

export async function setTaskFocusForUser(userId: string, taskId: string, focused: boolean) {
  return withSerializationRetry(() => prisma.$transaction(async (tx) => {
    const now = new Date();
    const task = await tx.task.findFirst({ where: { id: taskId, board: { userId } } });
    if (!task) throw new Error("Task not found.");
    if (focused && (task.status !== "IN_PROGRESS" || (task.visibleAt !== null && task.visibleAt > now))) {
      throw new Error("Only visible In Progress tasks can be added to Focus.");
    }
    await tx.task.update({
      where: { id: task.id },
      data: {
        focusedAt: focused ? task.focusedAt ?? now : null,
        ...(!focused ? { focusSortOrder: null } : {}),
        updatedAt: task.updatedAt,
      },
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
}

export async function markTaskDoneForUser(userId: string, taskId: string) {
  return withSerializationRetry(() => prisma.$transaction(
    async (tx) => {
      const task = await tx.task.findFirst({
        where: {
          id: taskId,
          board: {
            userId,
          },
        },
        include: {
          subtasks: {
            orderBy: {
              sortOrder: "asc",
            },
          },
        },
      });

      if (!task) {
        throw new Error("Task not found.");
      }

      const wasDone = task.status === PrismaTaskStatus.DONE;
      const sortOrder =
        wasDone
          ? task.sortOrder
          : await nextSortOrderForStatus(tx, task.boardId, PrismaTaskStatus.DONE);
      const { completedAt, archivedAt } = statusDates("DONE", task);

      const updatedTask = await tx.task.update({
        where: {
          id: taskId,
        },
        data: {
          status: PrismaTaskStatus.DONE,
          ...focusForStatus("DONE", task),
          sortOrder,
          completedAt,
          archivedAt,
        },
      });

      return updatedTask;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  ));
}

export async function getBoardSnapshot(userId: string, slug: string): Promise<BoardSnapshot | null> {
  const now = new Date();
  const board = await prisma.board.findFirst({
    where: {
      slug,
      userId,
    },
    include: {
      note: true,
      tasks: {
        where: visibleTasksWhere(now),
        include: taskInclude,
        orderBy: [
          {
            status: "asc",
          },
          {
            sortOrder: "asc",
          },
        ],
      },
    },
  });

  if (!board) {
    return null;
  }

  return {
    id: board.id,
    slug: board.slug,
    name: board.name,
    description: board.description,
    accentColor: board.accentColor,
    dashboardGroup: board.dashboardGroup,
    iconKey: board.iconKey,
    noteContent: board.note?.content ?? "",
    tasks: board.tasks.map(serializeTask),
  };
}

export async function createTaskForBoard(userId: string, boardSlug: string, input: TaskInput) {
  return prisma.$transaction(
    async (tx) => {
      const board = await tx.board.findFirst({
        where: {
          slug: boardSlug,
          userId,
        },
      });

      if (!board) {
        throw new Error("Board not found.");
      }

      const taskCount = await tx.task.count({ where: { boardId: board.id } });

      if (taskCount >= MAX_TASKS_PER_BOARD) {
        throw new Error(`This board has reached the maximum of ${MAX_TASKS_PER_BOARD} tasks.`);
      }

      const owner = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { timeZone: true } });
      const dueDate = parseDueDate(input.dueDate);
      const isDue = dueDate !== null && dueDate <= startOfDayInTimeZone(new Date(), owner.timeZone);
      const status = isDue && (input.status === "ICE_BOX" || input.status === "ON_DECK")
        ? "IN_PROGRESS"
        : input.status;
      const { completedAt, archivedAt } = statusDates(status);
      const sortOrder = await nextSortOrderForStatus(
        tx,
        board.id,
        status as PrismaTaskStatus,
      );

      const task = await tx.task.create({
        data: {
          id: randomUUID(),
          boardId: board.id,
          title: input.title,
          description: input.description,
          status: status as PrismaTaskStatus,
          ...focusForStatus(status),
          priority: input.priority as PrismaItemPriority,
          recurrence: input.recurrence as PrismaRecurrencePattern,
          sortOrder,
          dueDate,
          autoStartedDueDate: isDue && status === "IN_PROGRESS" ? dueDate : null,
          completedAt,
          archivedAt,
          subtasks: {
            create: input.subtasks.map((subtask, index) => ({
              id: randomUUID(),
              title: subtask.title,
              isComplete: subtask.isComplete,
              sortOrder: index,
            })),
          },
        },
        include: taskInclude,
      });

      return serializeTask(task);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}

type TaskMutationOptions = { visibleOnly?: boolean };

export async function updateTaskFieldsForUser(
  userId: string,
  taskId: string,
  fields: TaskFieldsInput,
  options: TaskMutationOptions = {},
) {
  return withSerializationRetry(() => prisma.$transaction(
    async (tx) => {
      const task = await tx.task.findFirst({
        where: {
          id: taskId,
          board: { userId },
          ...(options.visibleOnly ? visibleTasksWhere(new Date()) : {}),
        },
      });

      if (!task) {
        throw new Error("Task not found.");
      }

      const owner = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { timeZone: true } });
      const dueDate = fields.dueDate === undefined ? undefined : parseDueDate(fields.dueDate);
      const dueDateChanged = dueDate !== undefined && dueDate?.getTime() !== task.dueDate?.getTime();
      const requestedStatus = fields.status ?? task.status;
      const autoStart = dueDateChanged && dueDate !== null && dueDate <= startOfDayInTimeZone(new Date(), owner.timeZone) &&
        (requestedStatus === "ICE_BOX" || requestedStatus === "ON_DECK");
      const status = autoStart ? "IN_PROGRESS" : requestedStatus;
      const statusChanged = status !== task.status;
      const updatedTask = await tx.task.update({
        where: { id: taskId },
        data: {
          ...fields,
          dueDate,
          status,
          ...focusForStatus(status, task),
          ...(autoStart ? { autoStartedDueDate: dueDate } : {}),
          ...(statusChanged ? {
            sortOrder: await nextSortOrderForStatus(tx, task.boardId, status),
            ...statusDates(status, task),
          } : {}),
        },
        include: taskInclude,
      });

      return serializeTask(updatedTask);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  ));
}

export async function deleteTaskForUser(
  userId: string,
  taskId: string,
  options: TaskMutationOptions = {},
) {
  const deleted = await withSerializationRetry(() => prisma.task.deleteMany({
    where: {
      id: taskId,
      ...(options.visibleOnly ? visibleTasksWhere(new Date()) : {}),
      board: {
        userId,
      },
    },
  }));

  if (deleted.count === 0) {
    throw new Error("Task not found.");
  }
}

export async function createSubtaskForUser(
  userId: string,
  taskId: string,
  input: SubtaskCreateInput,
  options: TaskMutationOptions = {},
): Promise<SerializedTask> {
  return prisma.$transaction(
    async (tx) => {
      const task = await tx.task.findFirst({
        where: {
          id: taskId,
          ...(options.visibleOnly ? visibleTasksWhere(new Date()) : {}),
          board: {
            userId,
          },
        },
        include: taskInclude,
      });

      if (!task) {
        throw new Error("Task not found.");
      }

      if (task.subtasks.length >= 50) {
        throw new Error("Tasks can include up to 50 subtasks.");
      }

      const sortOrder =
        task.subtasks.reduce(
          (highestSortOrder, subtask) => Math.max(highestSortOrder, subtask.sortOrder),
          -1,
        ) + 1;

      const created = await tx.subtask.create({
        data: {
          id: randomUUID(),
          taskId: task.id,
          title: input.title,
          isComplete: input.isComplete ?? false,
          sortOrder,
        },
      });

      if (input.position !== undefined) {
        // Plain creates retain append behavior, so existing siblings may need regrouping.
        const siblings = [...task.subtasks].sort((a, b) =>
          Number(a.isComplete) - Number(b.isComplete) || a.sortOrder - b.sortOrder,
        );
        let position = Math.min(input.position, siblings.length);
        const activeCount = siblings.filter((item) => !item.isComplete).length;
        position = created.isComplete
          ? Math.max(activeCount, position)
          : Math.min(activeCount, position);
        siblings.splice(position, 0, created);
        for (const [index, sibling] of siblings.entries()) {
          await tx.subtask.update({
            where: { id: sibling.id },
            data: { sortOrder: index },
          });
        }
      }

      const parentTask = await tx.task.findUnique({
        where: {
          id: task.id,
        },
        include: taskInclude,
      });

      /* v8 ignore if */
      if (!parentTask) {
        throw new Error("Task not found.");
      }

      return serializeTask(parentTask);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}

export async function createLabelForTask(
  userId: string,
  taskId: string,
  input: LabelCreateInput,
): Promise<SerializedTask> {
  return prisma.$transaction(
    async (tx) => {
      const task = await tx.task.findFirst({
        where: {
          id: taskId,
          board: {
            userId,
          },
        },
        include: taskInclude,
      });

      if (!task) {
        throw new Error("Task not found.");
      }

      if (task.labels.length >= MAX_LABELS_PER_TASK) {
        throw new Error("Tasks can include up to 10 labels.");
      }

      const sortOrder =
        task.labels.reduce(
          (highestSortOrder, label) => Math.max(highestSortOrder, label.sortOrder),
          -1,
        ) + 1;

      await tx.taskLabel.create({
        data: {
          id: randomUUID(),
          taskId: task.id,
          text: input.text,
          color: input.color,
          sortOrder,
        },
      });

      const parentTask = await tx.task.findUnique({
        where: {
          id: task.id,
        },
        include: taskInclude,
      });

      /* v8 ignore if */
      if (!parentTask) {
        throw new Error("Task not found.");
      }

      return serializeTask(parentTask);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}

export async function createChecklistItemForTask(
  userId: string,
  taskId: string,
  input: ChecklistCreateInput,
): Promise<SerializedTask> {
  return prisma.$transaction(
    async (tx) => {
      const task = await tx.task.findFirst({
        where: {
          id: taskId,
          board: {
            userId,
          },
        },
        include: taskInclude,
      });

      if (!task) {
        throw new Error("Task not found.");
      }

      if (task.checklist.length >= MAX_CHECKLIST_ITEMS_PER_TASK) {
        throw new Error("Tasks can include up to 50 checklist items.");
      }

      const sortOrder =
        task.checklist.reduce(
          (highestSortOrder, item) => Math.max(highestSortOrder, item.sortOrder),
          -1,
        ) + 1;

      const created = await tx.checklistItem.create({
        data: {
          id: randomUUID(),
          taskId: task.id,
          text: input.text,
          isComplete: input.isComplete ?? false,
          sortOrder,
        },
      });

      if (input.position !== undefined) {
        const siblings = [...task.checklist].sort((a, b) => a.sortOrder - b.sortOrder);
        const position = Math.min(input.position, siblings.length);
        siblings.splice(position, 0, created);
        for (const [index, sibling] of siblings.entries()) {
          await tx.checklistItem.update({
            where: { id: sibling.id },
            data: { sortOrder: index },
          });
        }
      }

      const parentTask = await tx.task.findUnique({
        where: {
          id: task.id,
        },
        include: taskInclude,
      });

      /* v8 ignore if */
      if (!parentTask) {
        throw new Error("Task not found.");
      }

      return serializeTask(parentTask);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}

export async function assertCanCreateAttachmentForUser(userId: string, taskId: string) {
  const task = await prisma.task.findFirst({
    where: {
      id: taskId,
      board: {
        userId,
      },
    },
    select: {
      _count: {
        select: {
          attachments: true,
        },
      },
    },
  });

  if (!task) {
    throw new Error("Task not found.");
  }

  assertAttachmentLimit(task._count.attachments);
}

export async function createAttachmentRecord(
  userId: string,
  taskId: string,
  input: AttachmentRecordInput,
): Promise<SerializedTask> {
  return prisma.$transaction(
    async (tx) => {
      const task = await tx.task.findFirst({
        where: {
          id: taskId,
          board: {
            userId,
          },
        },
        include: taskInclude,
      });

      if (!task) {
        throw new Error("Task not found.");
      }

      assertAttachmentLimit(task.attachments.length);
      assertAttachmentStoragePath(task.id, input.storagePath);

      await tx.attachment.create({
        data: {
          id: randomUUID(),
          taskId: task.id,
          fileName: input.fileName,
          contentType: input.contentType,
          size: input.size,
          storagePath: input.storagePath,
        },
      });

      const parentTask = await tx.task.findUnique({
        where: {
          id: task.id,
        },
        include: taskInclude,
      });

      /* v8 ignore if */
      if (!parentTask) {
        throw new Error("Task not found.");
      }

      return serializeTask(parentTask);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}

export async function getAttachmentForDownload(userId: string, attachmentId: string) {
  const attachment = await prisma.attachment.findFirst({
    where: {
      id: attachmentId,
      task: {
        board: {
          userId,
        },
      },
    },
    select: {
      fileName: true,
      storagePath: true,
    },
  });

  if (!attachment) {
    throw new Error("Attachment not found.");
  }

  return attachment;
}

export async function updateSubtaskForUser(
  userId: string,
  subtaskId: string,
  input: SubtaskUpdateInput,
  options: TaskMutationOptions = {},
): Promise<SerializedTask> {
  return withSerializationRetry(() => prisma.$transaction(async (tx) => {
    const subtask = await tx.subtask.findFirst({
      where: {
        id: subtaskId,
      },
      select: {
        taskId: true,
        isComplete: true,
      },
    });

    if (!subtask) {
      throw new Error("Subtask not found.");
    }

    const updated = await tx.subtask.updateMany({
      where: {
        id: subtaskId,
        task: {
          ...(options.visibleOnly ? visibleTasksWhere(new Date()) : {}),
          board: {
            userId,
          },
        },
      },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.isComplete !== undefined ? { isComplete: input.isComplete } : {}),
      },
    });

    if (updated.count !== 1) {
      throw new Error("Subtask not found.");
    }

    if (input.isComplete !== undefined && input.isComplete !== subtask.isComplete) {
      const siblings = await tx.subtask.findMany({
        where: { taskId: subtask.taskId },
        orderBy: { sortOrder: "asc" },
      });
      const others = siblings.filter((sibling) => sibling.id !== subtaskId);
      const orderedIds = [
        ...others.filter((sibling) => !sibling.isComplete).map((sibling) => sibling.id),
        subtaskId,
        ...others.filter((sibling) => sibling.isComplete).map((sibling) => sibling.id),
      ];
      for (const [sortOrder, id] of orderedIds.entries()) {
        await tx.subtask.update({ where: { id }, data: { sortOrder } });
      }
    }

    const parentTask = await tx.task.findFirst({
      where: {
        id: subtask.taskId,
        board: {
          userId,
        },
      },
      include: taskInclude,
    });

    /* v8 ignore if */
    if (!parentTask) {
      throw new Error("Task not found.");
    }

    return serializeTask(parentTask);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
}

export async function updateChecklistItemForUser(
  userId: string,
  itemId: string,
  input: ChecklistUpdateInput,
): Promise<SerializedTask> {
  return prisma.$transaction(async (tx) => {
    const item = await tx.checklistItem.findFirst({
      where: {
        id: itemId,
      },
      select: {
        taskId: true,
      },
    });

    if (!item) {
      throw new Error("Checklist item not found.");
    }

    const updated = await tx.checklistItem.updateMany({
      where: {
        id: itemId,
        task: {
          board: {
            userId,
          },
        },
      },
      data: {
        ...(input.text !== undefined ? { text: input.text } : {}),
        ...(input.isComplete !== undefined ? { isComplete: input.isComplete } : {}),
      },
    });

    if (updated.count !== 1) {
      throw new Error("Checklist item not found.");
    }

    const parentTask = await tx.task.findFirst({
      where: {
        id: item.taskId,
        board: {
          userId,
        },
      },
      include: taskInclude,
    });

    /* v8 ignore if */
    if (!parentTask) {
      throw new Error("Task not found.");
    }

    return serializeTask(parentTask);
  });
}

export async function deleteSubtaskForUser(
  userId: string,
  subtaskId: string,
  options: TaskMutationOptions = {},
): Promise<SerializedTask> {
  return withSerializationRetry(() => prisma.$transaction(async (tx) => {
    const subtask = await tx.subtask.findFirst({
      where: {
        id: subtaskId,
      },
      select: {
        taskId: true,
      },
    });

    if (!subtask) {
      throw new Error("Subtask not found.");
    }

    const deleted = await tx.subtask.deleteMany({
      where: {
        id: subtaskId,
        task: {
          ...(options.visibleOnly ? visibleTasksWhere(new Date()) : {}),
          board: {
            userId,
          },
        },
      },
    });

    if (deleted.count !== 1) {
      throw new Error("Subtask not found.");
    }

    const parentTask = await tx.task.findFirst({
      where: {
        id: subtask.taskId,
        board: {
          userId,
        },
      },
      include: taskInclude,
    });

    /* v8 ignore if */
    if (!parentTask) {
      throw new Error("Task not found.");
    }

    return serializeTask(parentTask);
  }));
}

export async function deleteChecklistItemForUser(
  userId: string,
  itemId: string,
): Promise<SerializedTask> {
  return withSerializationRetry(() => prisma.$transaction(async (tx) => {
    const item = await tx.checklistItem.findFirst({
      where: {
        id: itemId,
      },
      select: {
        taskId: true,
      },
    });

    if (!item) {
      throw new Error("Checklist item not found.");
    }

    const deleted = await tx.checklistItem.deleteMany({
      where: {
        id: itemId,
        task: {
          board: {
            userId,
          },
        },
      },
    });

    if (deleted.count !== 1) {
      throw new Error("Checklist item not found.");
    }

    const parentTask = await tx.task.findFirst({
      where: {
        id: item.taskId,
        board: {
          userId,
        },
      },
      include: taskInclude,
    });

    /* v8 ignore if */
    if (!parentTask) {
      throw new Error("Task not found.");
    }

    return serializeTask(parentTask);
  }));
}

export async function deleteLabelForUser(
  userId: string,
  labelId: string,
): Promise<SerializedTask> {
  return withSerializationRetry(() => prisma.$transaction(async (tx) => {
    const label = await tx.taskLabel.findFirst({
      where: {
        id: labelId,
      },
      select: {
        taskId: true,
      },
    });

    if (!label) {
      throw new Error("Label not found.");
    }

    const deleted = await tx.taskLabel.deleteMany({
      where: {
        id: labelId,
        task: {
          board: {
            userId,
          },
        },
      },
    });

    if (deleted.count !== 1) {
      throw new Error("Label not found.");
    }

    const parentTask = await tx.task.findFirst({
      where: {
        id: label.taskId,
        board: {
          userId,
        },
      },
      include: taskInclude,
    });

    /* v8 ignore if */
    if (!parentTask) {
      throw new Error("Task not found.");
    }

    return serializeTask(parentTask);
  }));
}

export async function deleteAttachmentForUser(
  userId: string,
  attachmentId: string,
): Promise<SerializedTask> {
  const attachment = await prisma.attachment.findFirst({
    where: {
      id: attachmentId,
      task: {
        board: {
          userId,
        },
      },
    },
    select: {
      storagePath: true,
      taskId: true,
    },
  });

  if (!attachment) {
    throw new Error("Attachment not found.");
  }

  await removeStorageObject(attachment.storagePath);

  return withSerializationRetry(() => prisma.$transaction(async (tx) => {
    const deleted = await tx.attachment.deleteMany({
      where: {
        id: attachmentId,
        task: {
          board: {
            userId,
          },
        },
      },
    });

    if (deleted.count !== 1) {
      throw new Error("Attachment not found.");
    }

    const parentTask = await tx.task.findFirst({
      where: {
        id: attachment.taskId,
        board: {
          userId,
        },
      },
      include: taskInclude,
    });

    /* v8 ignore if */
    if (!parentTask) {
      throw new Error("Task not found.");
    }

    return serializeTask(parentTask);
  }));
}

export async function reorderSubtasksForUser(
  userId: string,
  taskId: string,
  input: SubtaskReorderInput,
): Promise<SerializedTask> {
  return prisma.$transaction(
    async (tx) => {
      const task = await tx.task.findFirst({
        where: {
          id: taskId,
          board: {
            userId,
          },
        },
        include: taskInclude,
      });

      if (!task) {
        throw new Error("Task not found.");
      }

      const currentSubtaskIds = new Set(task.subtasks.map((subtask) => subtask.id));
      const hasSameSubtasks =
        input.subtaskIds.length === task.subtasks.length &&
        input.subtaskIds.every((subtaskId) => currentSubtaskIds.has(subtaskId));

      if (!hasSameSubtasks) {
        throw new Error("Reorder payload does not match the task's subtasks.");
      }

      for (const [sortOrder, subtaskId] of input.subtaskIds.entries()) {
        const updated = await tx.subtask.updateMany({
          where: {
            id: subtaskId,
            taskId: task.id,
          },
          data: {
            sortOrder,
          },
        });

        /* v8 ignore if */
        if (updated.count !== 1) {
          throw new Error("Reorder payload does not match the task's subtasks.");
        }
      }

      const parentTask = await tx.task.findUnique({
        where: {
          id: task.id,
        },
        include: taskInclude,
      });

      /* v8 ignore if */
      if (!parentTask) {
        throw new Error("Task not found.");
      }

      return serializeTask(parentTask);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}

export async function reorderTasksForUser(userId: string, input: TaskReorderInput) {
  const submittedTaskIds = [...new Set(input.items.map((item) => item.taskId))];

  return withSerializationRetry(() => prisma.$transaction(
    async (tx) => {
      const tasks = await tx.task.findMany({
        where: {
          id: {
            in: submittedTaskIds,
          },
          board: {
            userId,
          },
        },
      });

      if (tasks.length !== submittedTaskIds.length) {
        throw new Error("One or more tasks could not be found.");
      }

      const boardIds = new Set(tasks.map((task) => task.boardId));

      if (boardIds.size !== 1) {
        throw new Error("Tasks must belong to a single board.");
      }

      const tasksById = new Map(tasks.map((task) => [task.id, task]));

      for (const item of input.items) {
        const task = tasksById.get(item.taskId);

        /* v8 ignore if */
        if (!task) {
          throw new Error("One or more tasks could not be found.");
        }

        const { completedAt, archivedAt } = statusDates(item.status, task);

        await tx.task.update({
          where: {
            id: item.taskId,
            board: {
              userId,
            },
          },
          data: {
            status: item.status as PrismaTaskStatus,
            ...focusForStatus(item.status, task),
            sortOrder: item.sortOrder,
            completedAt,
            archivedAt,
          },
        });
      }
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  ));
}

export async function updateBoardNote(userId: string, boardSlug: string, content: string, base?: string) {
  return prisma.$transaction(async (tx) => {
    // Lock the parent even when no note exists. Every note writer takes this lock,
    // so the read/check/upsert is serialized, including concurrent first saves.
    // NO KEY UPDATE still allows foreign-key checks for task inserts.
    const [board] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Board"
      WHERE "userId" = ${userId} AND "slug" = ${boardSlug}
      FOR NO KEY UPDATE
    `;
    if (!board) throw new Error("Board not found.");

    if (base !== undefined) {
      const note = await tx.boardNote.findUnique({ where: { boardId: board.id } });
      const storedContent = note?.content ?? "";
      const trimmedStoredContent = storedContent.trim();
      // A lost response may be retried after the original write committed.
      if (trimmedStoredContent === content) return;
      if (trimmedStoredContent !== base) return { content: storedContent };
    }

    await tx.boardNote.upsert({
      where: { boardId: board.id },
      create: { id: randomUUID(), boardId: board.id, content },
      update: { content },
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

/** Auto-detection must never replace an explicit setting, even with concurrent requests. */
export async function detectUserTimeZone(userId: string, timeZone: string) {
  await prisma.user.updateMany({
    where: { id: userId, timeZone: null },
    data: { timeZone },
  });
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { timeZone: true },
  });
  return user.timeZone;
}

export async function updateUserTheme(userId: string, preference: ThemePreference) {
  const user = await prisma.user.update({
    where: {
      id: userId,
    },
    data: {
      themePreference: themePreferenceToDb(preference),
    },
    select: {
      themePreference: true,
    },
  });

  return themePreferenceToUi(user.themePreference);
}

export async function updateUserProfile(userId: string, input: ProfileInput, passwordHash?: string) {
  const user = await prisma.user.update({
    where: {
      id: userId,
    },
    data: {
      name: input.name,
      email: input.email,
      themePreference: themePreferenceToDb(input.themePreference),
      ...(input.timeZone !== undefined ? { timeZone: input.timeZone } : {}),
      ...(passwordHash ? { passwordHash, passwordChangedAt: new Date() } : {}),
    },
    select: {
      id: true,
      name: true,
      email: true,
      avatarLabel: true,
      timeZone: true,
      themePreference: true,
      role: true,
      passwordChangedAt: true,
    },
  });

  return {
    ...user,
    themePreference: themePreferenceToUi(user.themePreference),
  };
}

function avatarLabelFor(name: string, email: string) {
  const initials = name
    .split(/\s+/)
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

  /* v8 ignore next */
  return initials || email[0]?.toUpperCase() || null;
}

export async function reorderBoardsForUser(userId: string, boardSlugs: string[]) {
  const uniqueSlugs = [...new Set(boardSlugs)];

  await prisma.$transaction(
    async (tx) => {
      const boards = await tx.board.findMany({
        where: {
          slug: { in: uniqueSlugs },
          userId,
        },
        select: { id: true },
      });

      if (boards.length !== uniqueSlugs.length) {
        throw new Error("One or more boards could not be found.");
      }

      for (let index = 0; index < uniqueSlugs.length; index += 1) {
        await tx.board.update({
          where: { userId_slug: { userId, slug: uniqueSlugs[index] } },
          data: { sortOrder: index },
        });
      }
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}

export async function createBoardForUser(userId: string, input: CreateBoardInput) {
  const slug = slugify(input.name);

  if (!slug) {
    throw new Error("Board name must produce a valid URL slug.");
  }

  const existing = await prisma.board.findFirst({
    where: { userId, slug },
    select: { id: true },
  });

  if (existing) {
    throw new Error("A board with that name already exists.");
  }

  const boardCount = await prisma.board.count({ where: { userId } });

  if (boardCount >= MAX_BOARDS_PER_USER) {
    throw new Error(`You've reached the maximum of ${MAX_BOARDS_PER_USER} boards.`);
  }

  const maxSort = await prisma.board.findFirst({
    where: { userId },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });

  const board = await prisma.board.create({
    data: {
      id: randomUUID(),
      userId,
      name: input.name,
      slug,
      description: input.description ?? null,
      iconKey: input.iconKey,
      accentColor: input.accentColor ?? null,
      dashboardGroup: input.dashboardGroup,
      sortOrder: (maxSort?.sortOrder ?? -1) + 1,
    },
    select: {
      slug: true,
      name: true,
      iconKey: true,
      accentColor: true,
    },
  });

  return board;
}

export async function updateBoardForUser(userId: string, currentSlug: string, input: UpdateBoardInput) {
  const board = await findBoardForUser(userId, currentSlug);

  if (!board) {
    throw new Error("Board not found.");
  }

  const newSlug = input.name ? slugify(input.name) : undefined;

  if (newSlug && newSlug !== currentSlug) {
    const conflict = await prisma.board.findFirst({
      where: { userId, slug: newSlug, id: { not: board.id } },
      select: { id: true },
    });

    if (conflict) {
      throw new Error("A board with that name already exists.");
    }
  }

  const updated = await prisma.board.update({
    where: { id: board.id },
    data: {
      ...(input.name !== undefined ? { name: input.name, slug: newSlug } : {}),
      ...(input.iconKey !== undefined ? { iconKey: input.iconKey } : {}),
      ...(input.dashboardGroup !== undefined ? { dashboardGroup: input.dashboardGroup } : {}),
      ...(input.accentColor !== undefined ? { accentColor: input.accentColor } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
    },
    select: {
      slug: true,
      name: true,
      iconKey: true,
      accentColor: true,
    },
  });

  return { updated, previousSlug: currentSlug };
}

export async function deleteBoardForUser(userId: string, slug: string) {
  return withSerializationRetry(async () => {
    const board = await findBoardForUser(userId, slug);

    if (!board) {
      throw new Error("Board not found.");
    }

    await prisma.board.delete({
      where: { id: board.id },
    });
  });
}

async function createUserWithStarterBoards(
  tx: Prisma.TransactionClient,
  {
    email,
    name,
    passwordHash,
  }: {
    email: string;
    name: string;
    passwordHash: string;
  },
) {
  const normalizedEmail = normalizeEmail(email);
  const user = await tx.user.create({
    data: {
      id: randomUUID(),
      avatarLabel: avatarLabelFor(name, normalizedEmail),
      email: normalizedEmail,
      name,
      passwordHash,
    },
    select: {
      id: true,
      name: true,
      email: true,
      avatarLabel: true,
      themePreference: true,
      role: true,
      passwordChangedAt: true,
    },
  });

  await tx.board.create({
    data: {
      id: randomUUID(),
      userId: user.id,
      name: starterBoard.name,
      slug: starterBoard.slug,
      description: starterBoard.description,
      iconKey: starterBoard.iconKey,
      dashboardGroup: starterBoard.dashboardGroup,
      sortOrder: 0,
    },
  });

  return {
    ...user,
    themePreference: themePreferenceToUi(user.themePreference),
  };
}

export async function createUserAccountWithInvitation({
  email,
  inviteToken,
  name,
  passwordHash,
}: {
  email: string;
  inviteToken: string;
  name: string;
  passwordHash: string;
}) {
  try {
    return await prisma.$transaction(async (tx) => {
      const now = new Date();
      const normalizedEmail = normalizeEmail(email);
      const invitation = await tx.invitation.findUnique({
        where: {
          tokenHash: hashToken(inviteToken),
        },
        select: {
          id: true,
          email: true,
          acceptedAt: true,
          expiresAt: true,
          revokedAt: true,
        },
      });

      if (
        !invitation ||
        invitation.email !== normalizedEmail ||
        invitation.acceptedAt ||
        invitation.revokedAt ||
        invitation.expiresAt <= now
      ) {
        return {
          status: "invalid-invitation" as const,
        };
      }

      const existingUser = await tx.user.findUnique({
        where: {
          email: normalizedEmail,
        },
        select: {
          id: true,
        },
      });

      if (existingUser) {
        return {
          status: "email-in-use" as const,
        };
      }

      const user = await createUserWithStarterBoards(tx, {
        email: normalizedEmail,
        name,
        passwordHash,
      });
      const claimedInvite = await tx.invitation.updateMany({
        where: {
          id: invitation.id,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: {
            gt: now,
          },
        },
        data: {
          acceptedAt: now,
          acceptedByUserId: user.id,
        },
      });

      if (claimedInvite.count === 0) {
        throw new InvitationAcceptanceConflictError();
      }

      return {
        status: "created" as const,
        user,
      };
    });
  } catch (error) {
    if (error instanceof InvitationAcceptanceConflictError) {
      return {
        status: "invalid-invitation" as const,
      };
    }

    throw error;
  }
}

const demoAccountTtlDays = 1;

/**
 * Provision an isolated, throwaway demo account (per the PROJECT.md "Demo access
 * exception"): a USER-role user with a time-limited demoExpiresAt and a fresh-UUID
 * copy of the full demo seed. Never logs in by password (the demo endpoint issues
 * the session); the password hash is random and unusable.
 */
export async function provisionDemoUser() {
  const id = randomUUID();
  const email = normalizeEmail(`demo-${id}@demo.local`);
  const name = "Bilbo Baggins";
  const passwordHash = await hash(randomUUID(), 12);
  const demoExpiresAt = addDays(new Date(), demoAccountTtlDays);

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        id,
        email,
        name,
        avatarLabel: avatarLabelFor(name, email),
        passwordHash,
        demoExpiresAt,
      },
      select: {
        id: true,
        name: true,
        email: true,
        passwordChangedAt: true,
      },
    });

    // Due dates are stored as UTC-midnight date-only values.
    const seedDay = startOfUtcDay(new Date());
    for (const board of expandDemoSeed()) {
      await tx.board.create({
        data: {
          id: randomUUID(),
          userId: user.id,
          name: board.name,
          slug: board.slug,
          description: board.description,
          iconKey: board.iconKey,
          dashboardGroup: board.dashboardGroup,
          sortOrder: board.sortOrder,
          note: {
            create: {
              id: randomUUID(),
              content: board.noteContent,
            },
          },
          tasks: {
            create: board.tasks.map((task) => ({
              id: randomUUID(),
              title: task.title,
              description: task.description,
              status: task.status as PrismaTaskStatus,
              sortOrder: task.sortOrder,
              dueDate: task.dueInDays ? addUtcCalendarTime(seedDay, { days: task.dueInDays }) : null,
              completedAt: task.completedDaysAgo ? subDays(new Date(), task.completedDaysAgo) : null,
              archivedAt: task.archivedDaysAgo ? subDays(new Date(), task.archivedDaysAgo) : null,
              subtasks: {
                create: task.subtasks.map((subtask) => ({
                  id: randomUUID(),
                  title: subtask.title,
                  isComplete: subtask.isComplete,
                  sortOrder: subtask.sortOrder,
                })),
              },
            })),
          },
        },
      });
    }

    return user;
  });
}

/**
 * Delete demo accounts past their demoExpiresAt (cascades their boards/tasks).
 * Real users (demoExpiresAt = null) are never matched. Returns the count deleted.
 */
export async function purgeExpiredDemoUsers() {
  const result = await prisma.user.deleteMany({
    where: { demoExpiresAt: { lt: new Date() } },
  });
  return result.count;
}

export async function findUserByEmail(email: string) {
  return prisma.user.findUnique({
    where: {
      email: normalizeEmail(email),
    },
    select: {
      id: true,
      name: true,
      email: true,
      passwordHash: true,
      passwordChangedAt: true,
    },
  });
}

export async function userExistsByEmail(email: string) {
  const user = await prisma.user.findUnique({
    where: {
      email: normalizeEmail(email),
    },
    select: { id: true },
  });

  return Boolean(user);
}

export async function createInvitation({
  email,
  invitedById,
}: {
  email: string;
  invitedById: string;
}) {
  const rawToken = generateRawToken();
  const normalizedEmail = normalizeEmail(email);
  const invitation = await prisma.$transaction(async (tx) => {
    const now = new Date();

    await tx.invitation.updateMany({
      where: {
        email: normalizedEmail,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: {
          gt: now,
        },
      },
      data: {
        revokedAt: now,
      },
    });

    return tx.invitation.create({
      data: {
        id: randomUUID(),
        email: normalizedEmail,
        tokenHash: hashToken(rawToken),
        invitedById,
        expiresAt: addDays(now, 7),
      },
      select: invitationListSelect,
    });
  });

  return {
    invitation: serializeInvitation(invitation),
    token: rawToken,
  };
}

export async function listInvitations(): Promise<SerializedInvitation[]> {
  const invitations = await prisma.invitation.findMany({
    orderBy: {
      createdAt: "desc",
    },
    select: invitationListSelect,
  });

  return invitations.map(serializeInvitation);
}

export async function revokeInvitation(invitationId: string) {
  return prisma.$transaction(async (tx) => {
    const result = await tx.invitation.updateMany({
      where: {
        id: invitationId,
        acceptedAt: null,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });

    if (result.count === 0) {
      return null;
    }

    return tx.invitation.findUnique({
      where: { id: invitationId },
      select: { id: true, email: true },
    });
  });
}

export async function createApiToken({
  createdById,
  expiresInDays,
  label,
  scopes,
}: {
  createdById: string;
  expiresInDays?: number;
  label: string;
  scopes: ApiTokenScope[];
}) {
  const rawToken = `wbk_${generateRawToken()}`;

  const token = await prisma.apiToken.create({
    data: {
      id: randomUUID(),
      label: label.trim(),
      tokenHash: hashToken(rawToken),
      prefix: rawToken.slice(0, 12),
      createdById,
      scopes,
      expiresAt: expiresInDays
        ? new Date(Date.now() + expiresInDays * MILLISECONDS_PER_DAY)
        : null,
    },
    select: apiTokenListSelect,
  });

  return {
    apiToken: serializeApiToken(token),
    token: rawToken,
  };
}

export async function listApiTokens(): Promise<SerializedApiToken[]> {
  const tokens = await prisma.apiToken.findMany({
    orderBy: {
      createdAt: "desc",
    },
    select: apiTokenListSelect,
  });

  return tokens.map(serializeApiToken);
}

export async function findActiveApiTokenByRawToken(rawToken: string) {
  if (!rawToken) {
    return null;
  }

  return prisma.apiToken.findFirst({
    where: {
      revokedAt: null,
      tokenHash: hashToken(rawToken),
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    select: { id: true, createdById: true, scopes: true },
  });
}

export async function touchApiTokenLastUsed(tokenId: string) {
  await prisma.apiToken.update({
    where: { id: tokenId },
    data: { lastUsedAt: new Date() },
  });
}

export async function revokeApiToken(tokenId: string) {
  return prisma.$transaction(async (tx) => {
    const result = await tx.apiToken.updateMany({
      where: {
        id: tokenId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });

    if (result.count === 0) {
      return null;
    }

    return tx.apiToken.findUnique({
      where: { id: tokenId },
      select: { id: true, label: true },
    });
  });
}

export async function getInvitationPreviewByToken(token: string) {
  const invitation = await prisma.invitation.findUnique({
    where: {
      tokenHash: hashToken(token),
    },
    select: {
      email: true,
      acceptedAt: true,
      expiresAt: true,
      revokedAt: true,
    },
  });

  if (!invitation || invitationStatus(invitation) !== "PENDING") {
    return null;
  }

  return {
    email: invitation.email,
    expiresAt: invitation.expiresAt.toISOString(),
  };
}

export async function createPasswordResetToken(userId: string) {
  const rawToken = generateRawToken();
  const expiresAt = addDays(new Date(), 1);

  await prisma.passwordResetToken.create({
    data: {
      id: randomUUID(),
      userId,
      tokenHash: hashToken(rawToken),
      expiresAt,
    },
  });

  return {
    token: rawToken,
    expiresAt,
  };
}

export async function resetPasswordWithToken(token: string, passwordHash: string) {
  return prisma.$transaction(async (tx) => {
    const resetToken = await tx.passwordResetToken.findFirst({
      where: {
        tokenHash: hashToken(token),
        usedAt: null,
        expiresAt: {
          gt: new Date(),
        },
      },
    });

    if (!resetToken) {
      return null;
    }

    const now = new Date();
    const claimedToken = await tx.passwordResetToken.updateMany({
      where: {
        id: resetToken.id,
        usedAt: null,
        expiresAt: {
          gt: now,
        },
      },
      data: {
        usedAt: now,
      },
    });

    if (claimedToken.count === 0) {
      return null;
    }

    const user = await tx.user.update({
      where: {
        id: resetToken.userId,
      },
      data: {
        passwordHash,
        passwordChangedAt: now,
      },
      select: {
        id: true,
        name: true,
        email: true,
        passwordChangedAt: true,
      },
    });

    return user;
  });
}
