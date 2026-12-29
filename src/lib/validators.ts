import { isValidTimeZone } from "@/lib/time-zone";
import {
  ALLOWED_ATTACHMENT_MIME,
  ATTACHMENT_MAX_BYTES,
  boardAccentPalette,
  boardIconKeys,
  boardGroups,
  boardStatuses,
  itemPriorities,
  labelColorPalette,
  recurrencePatterns,
  themePreferences,
} from "@/lib/domain";
import { z } from "zod";

function isValidDateOnly(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);

  if (!match) {
    return false;
  }

  const [, yearPart, monthPart, dayPart] = match;
  const year = Number(yearPart);
  const month = Number(monthPart);
  const day = Number(dayPart);
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function requiredTrimmedString(message: string) {
  return z.preprocess(
    (value) => (typeof value === "string" ? value : ""),
    z.string().trim().min(1, message),
  );
}

const subtaskSchema = z.object({
  id: z.string().trim().optional(),
  title: z
    .string()
    .trim()
    .min(1, "Subtask title is required.")
    .max(180, "Subtask titles should stay under 180 characters."),
  isComplete: z.boolean().default(false),
});

export const signInSchema = z.object({
  email: z.email("Enter a valid email address.").trim().toLowerCase(),
  password: z.string().min(8, "Password must be at least 8 characters."),
  rememberMe: z.boolean().default(false),
});

export const signUpSchema = z
  .object({
    name: z
      .string({ error: "Name is required." })
      .trim()
      .min(2, "Name must be at least 2 characters.")
      .max(80, "Name should stay under 80 characters."),
    email: z.email("Enter a valid email address.").trim().toLowerCase(),
    inviteToken: requiredTrimmedString("Invite token is required."),
    password: z
      .string({ error: "Password must be at least 8 characters." })
      .min(8, "Password must be at least 8 characters."),
    confirmPassword: z
      .string({ error: "Please confirm the password." })
      .min(8, "Please confirm the password."),
  })
  .refine((value) => value.password === value.confirmPassword, {
    message: "Passwords must match.",
    path: ["confirmPassword"],
  });

export const forgotPasswordSchema = z.object({
  email: z.email("Enter a valid email address.").trim().toLowerCase(),
});

export const resetPasswordSchema = z
  .object({
    token: z.string().trim().min(1, "Reset token is required."),
    password: z.string().min(8, "Password must be at least 8 characters."),
    confirmPassword: z.string().min(8, "Please confirm the password."),
  })
  .refine((value) => value.password === value.confirmPassword, {
    message: "Passwords must match.",
    path: ["confirmPassword"],
  });

export const invitePreviewSchema = z.object({
  token: requiredTrimmedString("Invite token is required."),
});

export const adminInvitationSchema = z.object({
  email: z.email("Enter a valid email address.").trim().toLowerCase(),
});

export const adminApiTokenSchema = z.object({
  label: z
    .string()
    .trim()
    .min(1, "Label is required.")
    .max(80, "Labels should stay under 80 characters."),
  scopes: z
    .array(
      z.enum([
        "BOARDS_READ",
        "BOARDS_WRITE",
        "TASKS_READ",
        "TASKS_WRITE",
        "SUBTASKS_READ",
        "SUBTASKS_WRITE",
      ]),
    )
    .min(1, "Select at least one scope."),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

export const MAX_TASKS_PER_BOARD = 1000;

export const taskInputSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, "Task title is required.")
      .max(180, "Task titles should stay under 180 characters."),
    description: z
      .string()
      .trim()
      .max(1200, "Descriptions should stay under 1200 characters.")
      .nullable()
      .transform((value) => (value ? value : null)),
    status: z.enum(boardStatuses),
    dueDate: z.preprocess((value) => {
      if (value === undefined || value === null) {
        return null;
      }
      if (typeof value !== "string") {
        return null;
      }
      const trimmed = value.trim();
      return trimmed === "" ? null : trimmed;
    }, z.union([z.null(), z.string()]).refine((value) => value === null || isValidDateOnly(value), {
      message: "Enter a valid due date.",
    })),
    priority: z.enum(itemPriorities).default("NONE"),
    recurrence: z.enum(recurrencePatterns).default("NONE"),
    subtasks: z.array(subtaskSchema).max(50, "Tasks can include up to 50 subtasks.").default([]),
  })
  .superRefine((value, context) => {
    const subtaskIds = new Set<string>();

    value.subtasks.forEach((subtask, index) => {
      if (!subtask.id || !subtaskIds.has(subtask.id)) {
        if (subtask.id) {
          subtaskIds.add(subtask.id);
        }

        return;
      }

      context.addIssue({
        code: "custom",
        message: "Task payload contains duplicate subtasks.",
        path: ["subtasks", index, "id"],
      });
    });
  });

export const taskFocusSchema = z.object({ focused: z.boolean() });

export const taskFieldsSchema = z.object({
  title: taskInputSchema.shape.title.optional(),
  description: taskInputSchema.shape.description.optional(),
  status: taskInputSchema.shape.status.optional(),
  dueDate: taskInputSchema.shape.dueDate.optional(),
  priority: taskInputSchema.shape.priority.removeDefault().optional(),
  recurrence: taskInputSchema.shape.recurrence.removeDefault().optional(),
}).refine((fields) => Object.values(fields).some((value) => value !== undefined), {
  message: "Include at least one task field.",
});

export const taskReorderSchema = z
  .object({
    items: z
      .array(
        z.object({
          taskId: z.string().trim().min(1),
          status: z.enum(boardStatuses),
          sortOrder: z.number().int().min(0),
        }),
      )
      .min(1, "Reorder payload must include at least one task.")
      .max(MAX_TASKS_PER_BOARD, "Reorder payload is too large."),
  })
  .superRefine((value, context) => {
    const taskIds = new Set<string>();

    value.items.forEach((item, index) => {
      if (!taskIds.has(item.taskId)) {
        taskIds.add(item.taskId);
        return;
      }

      context.addIssue({
        code: "custom",
        message: "Task reorder payload contains duplicate tasks.",
        path: ["items", index, "taskId"],
      });
    });
  });

export const subtaskCreateSchema = z.object({
  isComplete: z.boolean().optional(),
  position: z.number().int().min(0).optional(),
  title: z
    .string()
    .trim()
    .min(1, "Subtask title is required.")
    .max(180, "Subtask titles should stay under 180 characters."),
});

export const checklistCreateSchema = z.object({
  isComplete: z.boolean().optional(),
  position: z.number().int().min(0).optional(),
  text: z
    .string()
    .trim()
    .min(1, "Checklist item is required.")
    .max(180, "Checklist items should stay under 180 characters."),
});

export const labelCreateSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Label text is required.")
    .max(30, "Labels should stay under 30 characters."),
  color: z.enum(labelColorPalette as unknown as [string, ...string[]]),
});

export const attachmentMetaSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  contentType: z.enum(ALLOWED_ATTACHMENT_MIME as unknown as [string, ...string[]]),
  size: z.number().int().positive().max(ATTACHMENT_MAX_BYTES, "Files must be 10 MB or smaller."),
});

export const attachmentRecordSchema = attachmentMetaSchema.extend({
  storagePath: z.string().trim().min(1).max(512),
});

export const subtaskUpdateSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, "Subtask title is required.")
      .max(180, "Subtask titles should stay under 180 characters.")
      .optional(),
    isComplete: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field to update.",
  });

export const checklistUpdateSchema = z
  .object({
    text: z.string().trim().min(1).max(180).optional(),
    isComplete: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field to update.",
  });

export const subtaskReorderSchema = z
  .object({
    subtaskIds: z.array(z.string().trim().min(1)).min(1).max(50),
  })
  .superRefine((value, context) => {
    const seen = new Set<string>();

    value.subtaskIds.forEach((id, index) => {
      if (seen.has(id)) {
        context.addIssue({
          code: "custom",
          message: "Reorder payload contains duplicate subtask ids.",
          path: ["subtaskIds", index],
        });
      }

      seen.add(id);
    });
  });

export const dashboardReorderSchema = z
  .object({
    taskIds: z.array(z.string().trim().min(1)).min(1).max(400),
  })
  .superRefine((value, context) => {
    const seen = new Set<string>();

    value.taskIds.forEach((id, index) => {
      if (seen.has(id)) {
        context.addIssue({
          code: "custom",
          message: "Reorder payload contains duplicate task ids.",
          path: ["taskIds", index],
        });
      }

      seen.add(id);
    });
  });

export const boardReorderSchema = z
  .object({
    boardSlugs: z.array(z.string().trim().min(1)).min(1).max(100),
  })
  .superRefine((value, context) => {
    const seen = new Set<string>();

    value.boardSlugs.forEach((slug, index) => {
      if (seen.has(slug)) {
        context.addIssue({
          code: "custom",
          message: "Reorder payload contains duplicate board slugs.",
          path: ["boardSlugs", index],
        });
      }

      seen.add(slug);
    });
  });

export const noteSchema = z.object({
  content: z
    .string()
    .trim()
    .max(5000, "Notes should stay under 5000 characters."),
  base: z.string().trim().max(5000, "Notes should stay under 5000 characters.").optional(),
});

export const themePreferenceSchema = z.object({
  themePreference: z.enum(themePreferences),
});

const timeZoneValueSchema = z.string().max(64).refine(isValidTimeZone, "Enter a valid time zone.");

export const timeZoneSchema = z.object({ timeZone: timeZoneValueSchema });

export const profileSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Name must be at least 2 characters.")
      .max(80, "Name should stay under 80 characters."),
    email: z.email("Enter a valid email address.").trim().toLowerCase(),
    themePreference: z.enum(themePreferences),
    timeZone: timeZoneValueSchema.nullable().optional(),
    currentPassword: z.string().optional(),
    newPassword: z.string().optional(),
    confirmPassword: z.string().optional(),
  })
  .superRefine((value, context) => {
    const wantsPasswordChange = Boolean(value.newPassword || value.confirmPassword);

    if (!wantsPasswordChange) {
      return;
    }

    if (!value.newPassword || value.newPassword.length < 8) {
      context.addIssue({
        code: "custom",
        message: "New password must be at least 8 characters.",
        path: ["newPassword"],
      });
    }

    if (value.newPassword !== value.confirmPassword) {
      context.addIssue({
        code: "custom",
        message: "Passwords must match.",
        path: ["confirmPassword"],
      });
    }
  });

export const createBoardSchema = z.object({
  dashboardGroup: z.enum(boardGroups).optional(),
  name: z
    .string()
    .trim()
    .min(1, "Board name is required.")
    .max(60, "Board names should stay under 60 characters."),
  iconKey: z.enum(boardIconKeys as unknown as [string, ...string[]]).default("briefcase"),
  accentColor: z.enum(boardAccentPalette as unknown as [string, ...string[]]).optional(),
  description: z
    .string()
    .trim()
    .max(200, "Descriptions should stay under 200 characters.")
    .nullable()
    .optional()
    .transform((value) => (value ? value : null)),
});

export const updateBoardSchema = z.object({
  dashboardGroup: z.enum(boardGroups).optional(),
  name: z
    .string()
    .trim()
    .min(1, "Board name is required.")
    .max(60, "Board names should stay under 60 characters.")
    .optional(),
  iconKey: z.enum(boardIconKeys as unknown as [string, ...string[]]).optional(),
  accentColor: z.enum(boardAccentPalette as unknown as [string, ...string[]]).optional(),
  description: z
    .string()
    .trim()
    .max(200, "Descriptions should stay under 200 characters.")
    .nullable()
    .optional()
    .transform((value) => (value ? value : null)),
});

export type CreateBoardInput = z.infer<typeof createBoardSchema>;
export type UpdateBoardInput = z.infer<typeof updateBoardSchema>;

export type SignInInput = z.infer<typeof signInSchema>;
export type SignUpInput = z.infer<typeof signUpSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type InvitePreviewInput = z.infer<typeof invitePreviewSchema>;
export type AdminInvitationInput = z.infer<typeof adminInvitationSchema>;
export type AdminApiTokenInput = z.infer<typeof adminApiTokenSchema>;
export type TaskFieldsInput = z.infer<typeof taskFieldsSchema>;
export type TaskInput = z.infer<typeof taskInputSchema>;
export type TaskReorderInput = z.infer<typeof taskReorderSchema>;
export type DashboardReorderInput = z.infer<typeof dashboardReorderSchema>;
export type BoardReorderInput = z.infer<typeof boardReorderSchema>;
export type SubtaskCreateInput = z.infer<typeof subtaskCreateSchema>;
export type SubtaskUpdateInput = z.infer<typeof subtaskUpdateSchema>;
export type SubtaskReorderInput = z.infer<typeof subtaskReorderSchema>;
export type ChecklistCreateInput = z.infer<typeof checklistCreateSchema>;
export type ChecklistUpdateInput = z.infer<typeof checklistUpdateSchema>;
export type LabelCreateInput = z.infer<typeof labelCreateSchema>;
export type AttachmentMetaInput = z.infer<typeof attachmentMetaSchema>;
export type AttachmentRecordInput = z.infer<typeof attachmentRecordSchema>;
export type NoteInput = z.infer<typeof noteSchema>;
export type ProfileInput = z.infer<typeof profileSchema>;
