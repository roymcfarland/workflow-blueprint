"use client";

import { appFetch, isRequestFailure } from "@/lib/client-fetch";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction, type KeyboardEvent, type ReactNode } from "react";
import {
  closestCenter,
  DndContext,
  pointerWithin,
  rectIntersection,
  useDroppable,
  type CollisionDetection,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Check,
  CheckCheck,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  ClipboardList,
  GripVertical,
  Plus,
  Sparkles,
  Target,
  Trash2,
} from "lucide-react";

import { useToast } from "@/components/providers/toast-provider";

import { BoardIcon } from "@/components/board-icon";
import { apiTokenScopeLabels, scopeClassName } from "@/components/admin/api-tokens-admin";
import { useEditReturnFocus, useMenu } from "@/components/blueprint/interaction";
import { BlueprintButton } from "@/components/blueprint/button";
import { BlueprintCard } from "@/components/blueprint/card";
import { PageTitle } from "@/components/blueprint/page-title";
import {
  DASHBOARD_SECTION_COLUMNS_DEFAULT,
  readDashboardSectionColumns,
  writeDashboardSectionColumns,
  moveDashboardSection,
  type DashboardSectionColumn,
  type DashboardSectionId,
} from "@/lib/board-preferences";
import type { DashboardSnapshot, DashboardTaskSummary } from "@/lib/data";
import { keepSubtaskOrder, SUBTASK_COMPLETION_MOVE_DELAY_MS } from "@/lib/subtask-order";
import { useSubtaskMoveAnimation } from "@/lib/subtask-move-animation";
import { getBoardAccentColor } from "@/lib/domain";
import { cn, formatShortDate } from "@/lib/utils";

const chartCenter = 160;
const chartRadius = 108;
const chartStrokeWidth = 38;
const chartCircumference = 2 * Math.PI * chartRadius;

function getTaskListKey(tasks: DashboardTaskSummary[]) {
  return tasks
    .map((task) =>
      [
        task.id,
        task.title,
        task.status,
        task.priority,
        task.dueDate ?? "",
        task.updatedAt,
        task.boardSlug,
        task.boardName,
        task.boardIconKey,
        task.subtasks.map((subtask) => `${subtask.id}:${subtask.isComplete}`).join(","),
      ].join(":"),
    )
    .join("|");
}

function NewTaskMenu({ boards }: { boards: DashboardSnapshot["boardBreakdown"] }) {
  const [open, setOpen] = useState(false);
  const { triggerRef, menuRef } = useMenu(open, () => setOpen(false));

  if (boards.length === 0) {
    return null;
  }

  return (
    <div className="relative">
      <BlueprintButton aria-expanded={open} aria-haspopup="menu" ref={triggerRef} onClick={() => setOpen((value) => !value)} variant="hero">
        <Plus className="h-4 w-4" />
        New Task
      </BlueprintButton>
      {open ? (
        <>
          <button
            aria-hidden
            className="fixed inset-0 z-10"
            onClick={() => setOpen(false)}
            tabIndex={-1}
            type="button"
          />
          <div
            className="blueprint-surface absolute right-0 top-[calc(100%+0.5rem)] z-20 w-64 overflow-hidden p-1.5"
            role="menu"
            ref={menuRef}
          >
            <p className="px-3 pb-1 pt-2 text-xs font-semibold text-text-muted">
              Pick a board
            </p>
            {boards.map((board) => (
              <Link
                className="flex items-center gap-3 rounded-md px-3 py-2 text-sm font-semibold text-text-primary transition hover:bg-surface-control-hover focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
                href={`/boards/${board.slug}?new=1`}
                key={board.slug}
                onClick={() => setOpen(false)}
                role="menuitem"
              >
                <BoardIcon className="h-4 w-4 text-brand" iconKey={board.iconKey} />
                <span className="truncate">{board.name}</span>
              </Link>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

function SnapshotPanel({
  data,
  dragHandle,
}: {
  data: DashboardSnapshot;
  dragHandle?: ReactNode;
}) {
  const completionArcLength = (data.completionRate / 100) * chartCircumference;
  const completionTooltip = "Done ÷ (Up Next + In Progress + Done)";

  return (
    <BlueprintCard className="p-5 lg:p-6" surface="flat">
      <div className="space-y-6">
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {dragHandle}
              <h2 className="blueprint-display text-xl text-text-primary sm:text-2xl">
                Snapshot
              </h2>
            </div>
            <p className="blueprint-eyebrow">of active work</p>
          </div>

          <div className="grid items-center gap-5 sm:grid-cols-[auto_minmax(0,1fr)]">
            <div className="mx-auto flex aspect-square w-44 items-center justify-center sm:w-52">
              <svg
                aria-label={`${data.completionRate}% of active work is done`}
                className="h-full w-full"
                role="img"
                viewBox="0 0 320 320"
              >
                <defs>
                  <pattern
                    height="6"
                    id="snapshot-ring-hatch"
                    patternTransform="rotate(-55)"
                    patternUnits="userSpaceOnUse"
                    width="6"
                  >
                    <rect fill="var(--brand-fill)" height="6" width="6" />
                    <rect fill="rgba(255, 255, 255, 0.16)" height="6" width="2" />
                  </pattern>
                </defs>
                <circle
                  cx={chartCenter}
                  cy={chartCenter}
                  fill="none"
                  r={chartRadius}
                  stroke="var(--brand-soft)"
                  strokeWidth={chartStrokeWidth}
                />
                <circle
                  cx={chartCenter}
                  cy={chartCenter}
                  fill="none"
                  r={chartRadius}
                  stroke="url(#snapshot-ring-hatch)"
                  strokeDasharray={`${completionArcLength} ${chartCircumference - completionArcLength}`}
                  strokeLinecap="round"
                  strokeWidth={chartStrokeWidth}
                  transform={`rotate(-90 ${chartCenter} ${chartCenter})`}
                />
                <text
                  fill="var(--text-primary)"
                  fontSize="58"
                  fontWeight="700"
                  textAnchor="middle"
                  x={chartCenter}
                  y={chartCenter + 4}
                >
                  {data.completionRate}%
                </text>
                <text
                  fill="var(--text-muted)"
                  fontSize="16"
                  fontWeight="700"
                  textAnchor="middle"
                  x={chartCenter}
                  y={chartCenter + 32}
                >
                  DONE
                </text>
              </svg>
            </div>

            <div className="space-y-2">
              {data.boardBreakdown.map((segment) => (
                <Link
                  className="flex items-center justify-between gap-3 rounded-lg border border-line-soft bg-surface-control px-3 py-2 text-text-primary transition hover:border-line-strong hover:bg-surface-control-hover focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
                  href={`/boards/${segment.slug}`}
                  key={segment.slug}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className="h-3 w-3 shrink-0 rounded-full"
                      style={{
                        backgroundColor: segment.accentColor ?? getBoardAccentColor(segment.slug),
                      }}
                    />
                    <p className="truncate text-sm font-semibold">{segment.name}</p>
                  </div>
                  <p className="shrink-0 text-xs font-semibold text-text-muted">
                    {segment.percentage}% · {segment.totalTasks}
                  </p>
                </Link>
              ))}
            </div>
          </div>
        </div>

        <div className="space-y-4 border-t border-line-soft pt-5">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="blueprint-display text-xl text-text-primary sm:text-2xl">
              Completion Rate
            </h2>
            <span className="blueprint-eyebrow cursor-help" title={completionTooltip}>
              formula
            </span>
          </div>
          <p className="text-base text-text-muted">
            Share of active work that&apos;s done. Active = Up Next + In Progress + Done.
          </p>
          <p className="text-5xl font-semibold leading-none text-text-primary sm:text-6xl">
            {data.completionRate}%
          </p>
          <div className="space-y-2">
            <div className="h-3 overflow-hidden rounded-full border border-line-strong bg-surface-control">
              <div
                className="blueprint-fill h-full rounded-full"
                style={{ width: `${data.completionRate}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-xs font-semibold text-text-muted">
              <span>{data.doneCount} done</span>
              <span>{data.activeTaskCount} active</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 pt-2">
            <div className="rounded-lg border border-line-soft bg-surface-control p-3">
              <div className="flex items-center gap-2 text-text-muted">
                <ClipboardList className="h-3.5 w-3.5" />
                <span className="text-xs font-semibold">In Progress</span>
              </div>
              <p className="text-2xl font-semibold leading-tight text-text-primary">
                {data.inProgressCount}
              </p>
            </div>
            <div className="rounded-lg border border-line-soft bg-surface-control p-3">
              <div className="flex items-center gap-2 text-text-muted">
                <CheckCheck className="h-3.5 w-3.5" />
                <span className="text-xs font-semibold">Closed (7d)</span>
              </div>
              <p className="text-2xl font-semibold leading-tight text-text-primary">
                {data.closedLastSevenDays}
              </p>
            </div>
          </div>
        </div>
      </div>
    </BlueprintCard>
  );
}

const DoneUndoContext = createContext<Dispatch<SetStateAction<DashboardTaskSummary[]>> | null>(null);

function useDoneUndo() {
  const router = useRouter();
  const { showToast } = useToast();
  const setRestoredStaleTasks = useContext(DoneUndoContext)!;
  return (task: DashboardTaskSummary, restore: () => void, restoreStale = false) => {
    setRestoredStaleTasks((current) => current.filter((item) => item.id !== task.id));
    showToast("Marked done", "success", {
      label: "Undo",
      onAction: () => {
        void (async () => {
          try {
            const response = await appFetch(`/api/tasks/${task.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ status: task.status }),
            });
            if (!response.ok) throw new Error("Unable to undo status change.");
            restore();
            if (restoreStale) {
              // PATCH touches updatedAt: retain this undone row for the current visit
              // even though the refreshed server list no longer considers it stale.
              setRestoredStaleTasks((current) => [...current, task]);
            }
            router.refresh();
          } catch (error) {
            showToast(isRequestFailure(error) ? error.message : "Unable to undo status change.", "error");
          }
        })();
      },
    });
  };
}

function restoreTask(items: DashboardTaskSummary[], previous: DashboardTaskSummary[], taskId: string) {
  const task = previous.find((item) => item.id === taskId)!;
  const next = items.filter((item) => item.id !== taskId);
  next.splice(Math.min(previous.indexOf(task), next.length), 0, task);
  return next;
}

async function saveTaskFocus(taskId: string, focused: boolean) {
  const response = await appFetch(`/api/tasks/${taskId}/focus`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ focused }),
  });
  if (!response.ok) throw new Error("Unable to update focus.");
}

function FocusToggle({ task, disabled }: { task: DashboardTaskSummary; disabled: boolean }) {
  const router = useRouter();
  const { showToast } = useToast();
  const [focused, setFocused] = useState(task.focused);
  const [pending, setPending] = useState(false);
  async function toggle() {
    const previous = focused;
    setFocused(!previous);
    setPending(true);
    try {
      await saveTaskFocus(task.id, !previous);
      router.refresh();
    } catch (error) {
      setFocused(previous);
      showToast(isRequestFailure(error) ? error.message : "Unable to update focus.", "error");
    } finally {
      setPending(false);
    }
  }
  return (
    <button
      aria-label={focused ? `Remove ${task.title} from Focus` : `Add ${task.title} to Focus`}
      aria-pressed={focused}
      className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition hover:text-brand focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2 disabled:opacity-30",
        focused ? "bg-brand/15 text-brand" : "text-text-muted")}
      disabled={disabled || pending}
      onClick={() => void toggle()}
      type="button"
    ><Target className="h-4 w-4" /></button>
  );
}

function FocusPanel({ tasks, doneTasks, dragHandle }: {
  tasks: DashboardTaskSummary[]; doneTasks: DashboardTaskSummary[]; dragHandle: ReactNode;
}) {
  const router = useRouter();
  const showDoneUndo = useDoneUndo();
  const [items, setItems] = useState(tasks);
  const [completed, setCompleted] = useState(doneTasks);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const total = items.length + completed.length;

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  async function persistOrder(next: DashboardTaskSummary[]) {
    const previous = items;
    setItems(next);
    setPending(true);
    setError(null);
    try {
      const response = await appFetch("/api/dashboard/focus/reorder", {
        body: JSON.stringify({ taskIds: next.map((task) => task.id) }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      if (!response.ok) throw new Error("Unable to save the new order.");
    } catch {
      setItems(previous);
      setError("Unable to save the new order.");
    } finally {
      setPending(false);
    }
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    void persistOrder(arrayMove(items,
      items.findIndex((task) => task.id === active.id),
      items.findIndex((task) => task.id === over.id)));
  }

  async function remove(task: DashboardTaskSummary) {
    const previous = items;
    setItems(items.filter((item) => item.id !== task.id));
    setPending(true);
    setError(null);
    try {
      await saveTaskFocus(task.id, false);
      router.refresh();
    } catch (error) {
      setItems(previous);
      setError(isRequestFailure(error) ? error.message : "Unable to update focus.");
    } finally {
      setPending(false);
    }
  }

  async function markDone(task: DashboardTaskSummary) {
    const previous = items;
    const previousCompleted = completed;
    setItems(items.filter((item) => item.id !== task.id));
    setCompleted([task, ...completed]);
    setPending(true);
    setError(null);
    try {
      const response = await appFetch(`/api/tasks/${task.id}/done`, {
        method: "POST", headers: { "Content-Type": "application/json" },
      });
      if (!response.ok) throw new Error("Unable to mark the task done.");
      showDoneUndo(task, () => {
        setItems((current) => restoreTask(current, previous, task.id));
        setCompleted((current) => current.filter((item) => item.id !== task.id));
      });
      router.refresh();
    } catch (error) {
      setItems(previous);
      setCompleted(previousCompleted);
      setError(isRequestFailure(error) ? error.message : "Unable to mark the task done.");
    } finally {
      setPending(false);
    }
  }

  return (
    <BlueprintCard className="p-5 lg:p-6" surface="flat">
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">{dragHandle}<h2 className="blueprint-display text-xl text-text-primary sm:text-2xl">Focus</h2></div>
          <Target className="h-5 w-5 text-brand" />
        </div>
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
        {total === 0 ? (
          <p className="rounded-lg border border-dashed border-line-soft px-4 py-6 text-center text-sm text-text-muted">
            Nothing in focus yet. Use the target button on an In Progress task to add it.
          </p>
        ) : (
          <>
            <div className="space-y-2">
              <p className="text-sm text-text-muted">{completed.length} of {total} done today</p>
              <div role="progressbar" aria-label="Focus tasks done today" aria-valuemin={0} aria-valuemax={total} aria-valuenow={completed.length}
                aria-valuetext={`${completed.length} of ${total} done today`} className="h-2 overflow-hidden rounded-full bg-line-soft">
                <div className="blueprint-fill h-full" style={{ width: `${completed.length / total * 100}%` }} />
              </div>
            </div>
            <DndContext id="dashboard-focus" sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext items={items.map((task) => task.id)} strategy={verticalListSortingStrategy}>
                <div className="space-y-2">
                  {items.map((task) => (
                    <SortableFocusRow key={task.id} task={task} pending={pending} onRemove={remove} onDone={markDone} />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          </>
        )}
      </div>
    </BlueprintCard>
  );
}

function SortableFocusRow({ task, pending, onRemove, onDone }: {
  task: DashboardTaskSummary;
  pending: boolean;
  onRemove: (task: DashboardTaskSummary) => Promise<void>;
  onDone: (task: DashboardTaskSummary) => Promise<void>;
}) {
  const { attributes, listeners, setActivatorNodeRef, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: task.id, disabled: pending });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("flex items-center justify-between gap-3 rounded-lg border border-line-soft bg-surface-control px-3 py-2.5", isDragging && "opacity-60")}>
      <div className="flex min-w-0 items-center gap-2">
        <button aria-label={`Reorder ${task.title}`} disabled={pending}
          className="flex h-6 w-6 shrink-0 cursor-grab items-center justify-center text-text-muted active:cursor-grabbing"
          ref={setActivatorNodeRef} type="button" {...attributes} {...listeners}>
          <GripVertical className="h-4 w-4" />
        </button>
        <BoardIcon className="h-4 w-4 shrink-0" iconKey={task.boardIconKey}
          style={{ color: task.boardAccentColor ?? getBoardAccentColor(task.boardSlug) }} />
        <div className="min-w-0">
          <Link href={`/boards/${task.boardSlug}?task=${task.id}`}
            className="block truncate text-sm font-semibold text-text-primary transition hover:text-brand focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2">{task.title}</Link>
          <p className="truncate text-xs text-text-muted">{task.boardName}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button aria-label={`Remove ${task.title} from Focus`} aria-pressed={true} disabled={pending}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand/15 text-brand transition focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2 disabled:opacity-30"
          onClick={() => void onRemove(task)} type="button"><Target className="h-4 w-4" /></button>
        <button aria-label={`Mark ${task.title} done`} disabled={pending}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line-strong transition focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2 disabled:opacity-30"
          onClick={() => void onDone(task)} style={{ color: "var(--status-done)" }} type="button"><Check className="h-4 w-4" /></button>
      </div>
    </div>
  );
}

function InProgressPanel({
  title,
  dndId,
  tasks,
  dragHandle,
}: {
  title: string;
  dndId: string;
  tasks: DashboardTaskSummary[];
  dragHandle?: ReactNode;
}) {
  const router = useRouter();
  const showDoneUndo = useDoneUndo();
  const [items, setItems] = useState(tasks);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const sourceTasksRef = useRef(tasks);
  useEffect(() => {
    if (sourceTasksRef.current === tasks) return;
    sourceTasksRef.current = tasks;
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) setItems(tasks);
    });
    return () => { mounted = false; };
  }, [tasks]);

  async function persistOrder(next: DashboardTaskSummary[]) {
    const previous = items;
    setItems(next);
    setPending(true);
    setError(null);

    try {
      const response = await appFetch("/api/dashboard/in-progress/reorder", {
        body: JSON.stringify({ taskIds: next.map((task) => task.id) }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });

      if (!response.ok) {
        throw new Error("Unable to save the new order.");
      }
    } catch (err) {
      setItems(previous);
      /* v8 ignore next */
      setError(err instanceof Error ? err.message : "Unable to save the new order.");
    } finally {
      setPending(false);
    }
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) {
      return;
    }

    const oldIndex = items.findIndex((task) => task.id === active.id);
    const newIndex = items.findIndex((task) => task.id === over.id);
    /* v8 ignore if */
    if (oldIndex < 0 || newIndex < 0) {
      return;
    }

    void persistOrder(arrayMove(items, oldIndex, newIndex));
  }

  async function markDone(taskId: string) {
    const previous = items;
    setItems((current) => current.filter((task) => task.id !== taskId));
    setPending(true);
    setError(null);

    try {
      const response = await appFetch(`/api/tasks/${taskId}/done`, {
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });

      if (!response.ok) {
        throw new Error("Unable to mark the task done.");
      }

      showDoneUndo(previous.find((task) => task.id === taskId)!, () => {
        setItems((current) => restoreTask(current, previous, taskId));
      });
      router.refresh();
    } catch (err) {
      setItems(previous);
      /* v8 ignore next */
      setError(err instanceof Error ? err.message : "Unable to mark the task done.");
    } finally {
      setPending(false);
    }
  }

  return (
    <BlueprintCard className="p-5 lg:p-6" surface="flat">
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {dragHandle}
            <h2 className="blueprint-display text-xl text-text-primary sm:text-2xl">
              {title}
            </h2>
          </div>
          <ClipboardList className="h-5 w-5 text-text-muted" />
        </div>

        {error ? <p className="text-sm text-danger">{error}</p> : null}

        {items.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line-soft px-4 py-6 text-center text-sm text-text-muted">
            Nothing in progress right now.
          </p>
        ) : (
          <DndContext
            collisionDetection={closestCenter}
            id={dndId}
            onDragEnd={handleDragEnd}
            sensors={sensors}
          >
            <SortableContext
              items={items.map((task) => task.id)}
              strategy={verticalListSortingStrategy}
            >
              <div className="space-y-2">
                {items.map((task) => (
                  <SortableInProgressRow
                    key={task.id}
                    onDone={markDone}
                    pending={pending}
                    task={task}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </div>
    </BlueprintCard>
  );
}

function SortableInProgressRow({
  task,
  pending,
  onDone,
}: {
  task: DashboardTaskSummary;
  pending: boolean;
  onDone: (taskId: string) => void;
}) {
  const router = useRouter();
  const { showToast } = useToast();
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id });
  const [expanded, setExpanded] = useState(false);
  const [subtasks, setSubtasks] = useState(task.subtasks);
  const [subtaskPending, setSubtaskPending] = useState(false);
  const [subtaskError, setSubtaskError] = useState<string | null>(null);

  const completionMoveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const { setRowRef, prepareMove, cancelAnimations } = useSubtaskMoveAnimation();
  const latestServerSubtasksRef = useRef(task.subtasks);
  const sourceSubtasksRef = useRef(task.subtasks);

  useEffect(() => {
    if (sourceSubtasksRef.current === task.subtasks) return;
    sourceSubtasksRef.current = task.subtasks;
    latestServerSubtasksRef.current = task.subtasks;
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) {
        setSubtasks((current) => completionMoveTimerRef.current === undefined
          ? task.subtasks
          : keepSubtaskOrder(current, task.subtasks, (subtask) => subtask.id));
      }
    });
    return () => { mounted = false; };
  }, [task.subtasks]);

  useEffect(() => () => clearTimeout(completionMoveTimerRef.current), []);

  const hasSubtasks = subtasks.length > 0;
  const completedCount = subtasks.filter((subtask) => subtask.isComplete).length;
  const subtaskSensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  async function toggleSubtask(subtaskId: string, isComplete: boolean) {
    const previous = subtasks;
    setSubtasks((current) =>
      current.map((subtask) =>
        subtask.id === subtaskId ? { ...subtask, isComplete } : subtask,
      ),
    );
    setSubtaskPending(true);
    setSubtaskError(null);

    try {
      const response = await appFetch(`/api/subtasks/${subtaskId}`, {
        body: JSON.stringify({ isComplete }),
        headers: { "Content-Type": "application/json" },
        method: "PATCH",
      });

      if (!response.ok) {
        throw new Error("Unable to update the subtask.");
      }

      const result = await response.json().catch(() => null) as { task?: { subtasks: DashboardTaskSummary["subtasks"] } } | null;
      latestServerSubtasksRef.current = result?.task?.subtasks ?? previous.map((subtask) =>
        subtask.id === subtaskId ? { ...subtask, isComplete } : subtask);
      clearTimeout(completionMoveTimerRef.current);
      completionMoveTimerRef.current = setTimeout(() => {
        completionMoveTimerRef.current = undefined;
        prepareMove();
        setSubtasks(latestServerSubtasksRef.current);
      }, SUBTASK_COMPLETION_MOVE_DELAY_MS);
      router.refresh();
    } catch (err) {
      setSubtasks(previous);
      /* v8 ignore next */
      setSubtaskError(err instanceof Error ? err.message : "Unable to update the subtask.");
    } finally {
      setSubtaskPending(false);
    }
  }

  async function renameSubtask(subtaskId: string, title: string) {
    const previous = subtasks;
    setSubtasks((current) =>
      current.map((subtask) =>
        subtask.id === subtaskId ? { ...subtask, title } : subtask,
      ),
    );
    setSubtaskPending(true);
    setSubtaskError(null);

    try {
      const response = await appFetch(`/api/subtasks/${subtaskId}`, {
        body: JSON.stringify({ title }),
        headers: { "Content-Type": "application/json" },
        method: "PATCH",
      });

      if (!response.ok) {
        throw new Error("Unable to update the subtask.");
      }

      latestServerSubtasksRef.current = latestServerSubtasksRef.current.map((subtask) =>
        subtask.id === subtaskId ? { ...subtask, title } : subtask);
      router.refresh();
    } catch (err) {
      setSubtasks(previous);
      /* v8 ignore next */
      setSubtaskError(err instanceof Error ? err.message : "Unable to update the subtask.");
    } finally {
      setSubtaskPending(false);
    }
  }

  async function deleteSubtask(subtaskId: string) {
    const previous = subtasks;
    const position = previous.findIndex((item) => item.id === subtaskId);
    const removed = previous[position];
    setSubtasks((current) => current.filter((s) => s.id !== subtaskId));
    setSubtaskPending(true);
    setSubtaskError(null);
    try {
      const response = await appFetch(`/api/subtasks/${subtaskId}`, { method: "DELETE" });
      if (!response.ok) {
        throw new Error("Unable to delete the subtask.");
      }
      latestServerSubtasksRef.current = latestServerSubtasksRef.current.filter((subtask) => subtask.id !== subtaskId);
      router.refresh();
      showToast("Subtask removed.", "success", {
        label: "Undo",
        onAction: () => {
          void (async () => {
            const fallback = "Unable to restore the subtask.";
            try {
              const response = await appFetch(`/api/tasks/${task.id}/subtasks`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ title: removed.title, isComplete: removed.isComplete, position }),
              });
              const result = await response.json().catch(() => null) as {
                message?: string;
                task?: { subtasks: DashboardTaskSummary["subtasks"] };
              } | null;
              if (!response.ok || !result?.task) {
                showToast(result?.message ?? fallback, "error");
                return;
              }
              latestServerSubtasksRef.current = result.task.subtasks;
              setSubtasks(result.task.subtasks);
              router.refresh();
            } catch (error) {
              showToast(isRequestFailure(error) ? error.message : fallback, "error");
            }
          })();
        },
      });
    } catch (err) {
      setSubtasks(previous);
      /* v8 ignore next */
      setSubtaskError(err instanceof Error ? err.message : "Unable to delete the subtask.");
    } finally {
      setSubtaskPending(false);
    }
  }

  async function reorderSubtasks(next: typeof subtasks) {
    const previous = subtasks;
    setSubtasks(next);
    setSubtaskPending(true);
    setSubtaskError(null);
    try {
      const response = await appFetch(`/api/tasks/${task.id}/subtasks/reorder`, {
        body: JSON.stringify({ subtaskIds: next.map((s) => s.id) }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      if (!response.ok) {
        throw new Error("Unable to reorder subtasks.");
      }
      router.refresh();
    } catch (err) {
      setSubtasks(previous);
      /* v8 ignore next */
      setSubtaskError(err instanceof Error ? err.message : "Unable to reorder subtasks.");
    } finally {
      setSubtaskPending(false);
    }
  }

  function handleSubtaskDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) {
      return;
    }
    const oldIndex = subtasks.findIndex((s) => s.id === active.id);
    const newIndex = subtasks.findIndex((s) => s.id === over.id);
    /* v8 ignore if */
    if (oldIndex < 0 || newIndex < 0) {
      return;
    }
    clearTimeout(completionMoveTimerRef.current);
    completionMoveTimerRef.current = undefined;
    void reorderSubtasks(arrayMove(subtasks, oldIndex, newIndex));
  }

  return (
    <div
      className={cn(
        "rounded-lg border border-line-soft bg-surface-control",
        isDragging && "opacity-60",
      )}
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <div className="flex items-center justify-between gap-3 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {hasSubtasks ? (
            <button
              aria-expanded={expanded}
              aria-label={
                expanded
                  ? `Hide subtasks for ${task.title}`
                  : `Show subtasks for ${task.title}`
              }
              className="flex h-6 w-6 shrink-0 items-center justify-center text-text-muted transition hover:text-text-primary"
              onClick={() => setExpanded((value) => !value)}
              type="button"
            >
              {expanded ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
            </button>
          ) : (
            <span aria-hidden className="inline-block h-6 w-6 shrink-0" />
          )}
          <button
            aria-label={`Reorder ${task.title}`}
            className="flex h-6 w-6 shrink-0 cursor-grab items-center justify-center text-text-muted active:cursor-grabbing"
            ref={setActivatorNodeRef}
            type="button"
            {...attributes}
            {...listeners}
          >
            <GripVertical className="h-4 w-4" />
          </button>
          <BoardIcon
            className="h-4 w-4 shrink-0"
            iconKey={task.boardIconKey}
            style={{ color: task.boardAccentColor ?? getBoardAccentColor(task.boardSlug) }}
          />
          <div className="min-w-0">
            <Link
              className="block truncate text-sm font-semibold text-text-primary transition hover:text-brand focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
              href={`/boards/${task.boardSlug}?task=${task.id}`}
            >
              {task.title}
            </Link>
            <p className="truncate text-xs text-text-muted">
              {task.boardName}
              {hasSubtasks ? ` · ${completedCount}/${subtasks.length}` : ""}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <FocusToggle key={`${task.id}:${task.focused}`} task={task} disabled={pending} />
        <button
          aria-label={`Mark ${task.title} done`}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line-strong transition disabled:opacity-30"
          disabled={pending}
          onClick={() => onDone(task.id)}
          style={{ color: "var(--status-done)" }}
          type="button"
        >
          <Check className="h-4 w-4" />
        </button>
        </div>
      </div>

      {expanded && hasSubtasks ? (
        <div className="space-y-1.5 border-t border-line-soft py-2 pl-9 pr-3">
          {subtaskError ? <p className="text-xs text-danger">{subtaskError}</p> : null}
          <DndContext
            collisionDetection={closestCenter}
            id={`dashboard-subtasks-${task.id}`}
            onDragStart={cancelAnimations}
            onDragEnd={handleSubtaskDragEnd}
            sensors={subtaskSensors}
          >
            <SortableContext
              items={subtasks.map((s) => s.id)}
              strategy={verticalListSortingStrategy}
            >
              <div className="space-y-1">
                {subtasks.map((subtask) => (
                  <SortableDashboardSubtaskRow
                    key={subtask.id}
                    disabled={subtaskPending}
                    onDelete={deleteSubtask}
                    onRename={renameSubtask}
                    onToggle={toggleSubtask}
                    subtask={subtask}
                    rowRef={(element) => setRowRef(subtask.id, element)}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        </div>
      ) : null}
    </div>
  );
}

function SortableDashboardSubtaskRow({
  subtask,
  disabled,
  onToggle,
  onDelete,
  onRename,
  rowRef,
}: {
  subtask: DashboardTaskSummary["subtasks"][number];
  disabled: boolean;
  rowRef: (element: HTMLDivElement | null) => void;
  onToggle: (subtaskId: string, isComplete: boolean) => void;
  onDelete: (subtaskId: string) => void;
  onRename: (subtaskId: string, title: string) => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(subtask.title);
  const editSettledRef = useRef(false);
  const { returnFocus, triggerRef } = useEditReturnFocus();
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: subtask.id });

  function startEditing() {
    /* v8 ignore if */
    if (disabled) {
      return;
    }
    editSettledRef.current = false;
    setDraftTitle(subtask.title);
    setIsEditing(true);
  }

  function commitEditing() {
    /* v8 ignore if */
    if (editSettledRef.current) {
      return;
    }
    editSettledRef.current = true;

    const title = draftTitle.trim();
    returnFocus();
    setIsEditing(false);

    if (!title || title === subtask.title) {
      setDraftTitle(subtask.title);
      return;
    }

    setDraftTitle(title);
    onRename(subtask.id, title);
  }

  function cancelEditing() {
    /* v8 ignore if */
    if (editSettledRef.current) {
      return;
    }
    editSettledRef.current = true;
    setDraftTitle(subtask.title);
    returnFocus();
    setIsEditing(false);
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      commitEditing();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancelEditing();
    }
  }

  return (
    <div
      className={cn(
        "flex items-center gap-2 text-sm text-text-primary",
        subtask.isComplete && !isEditing && "text-text-muted line-through",
        isDragging && "opacity-60",
      )}
      ref={(element) => { setNodeRef(element); rowRef(element); }}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <button
        aria-label="Reorder subtask"
        className="flex h-6 w-6 min-h-7 min-w-7 shrink-0 cursor-grab items-center justify-center rounded-md text-text-muted active:cursor-grabbing"
        disabled={disabled}
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
      >
        <GripVertical className="h-4 w-4" />
      </button>
      {isEditing ? (
        <input
          aria-label={`Subtask title for ${subtask.title}`}
          autoFocus
          className="min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-2 py-0.5 text-subtask font-medium outline-none transition focus:border-brand disabled:opacity-30"
          disabled={disabled}
          onBlur={commitEditing}
          onChange={(event) => setDraftTitle(event.target.value)}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={handleInputKeyDown}
          type="text"
          value={draftTitle}
        />
      ) : (
        <button
          aria-label={`Edit subtask ${subtask.title}`}
          className="min-w-0 flex-1 text-left text-subtask font-medium transition disabled:cursor-not-allowed disabled:opacity-30"
          disabled={disabled}
          onClick={startEditing}
          ref={triggerRef}
          type="button"
        >
          {subtask.title}
        </button>
      )}
      <button
        aria-label={subtask.isComplete ? "Mark subtask incomplete" : "Mark subtask complete"}
        aria-pressed={subtask.isComplete}
        className={cn(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition",
          subtask.isComplete ? "text-success" : "text-text-muted hover:text-success",
        )}
        disabled={disabled}
        onClick={() => onToggle(subtask.id, !subtask.isComplete)}
        type="button"
      >
        <CircleCheck className="h-5 w-5" strokeWidth={2} />
      </button>
      <button
        aria-label="Remove subtask"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-muted transition hover:text-danger"
        disabled={disabled}
        onClick={() => onDelete(subtask.id)}
        type="button"
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  );
}

function DueTaskRow({
  onDone,
  pending,
  task,
  tone,
}: {
  onDone: (taskId: string) => void;
  pending: boolean;
  task: DashboardTaskSummary;
  tone: "overdue" | "due-today" | "due-soon";
}) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-line-soft bg-surface-control px-3 py-2.5">
      <BoardIcon
        className="h-4 w-4 shrink-0"
        iconKey={task.boardIconKey}
        style={{ color: task.boardAccentColor ?? getBoardAccentColor(task.boardSlug) }}
      />
      <div className="min-w-0 flex-1">
        <Link
          className="block truncate text-sm font-semibold text-text-primary transition hover:text-brand focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
          href={`/boards/${task.boardSlug}?task=${task.id}`}
        >
          {task.title}
        </Link>
        <p className="truncate text-xs text-text-muted">{task.boardName}</p>
      </div>
      {task.dueDate ? (
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line-soft bg-surface-control px-2 py-1 text-xs font-semibold text-text-muted",
            tone === "overdue" && "border-danger/40 bg-danger-soft text-danger",
            tone === "due-today" &&
              "border-due-today/40 bg-due-today-soft text-due-today",
            tone === "due-soon" && "border-accent bg-accent-soft text-text-primary",
          )}
        >
          <CalendarDays className="h-3.5 w-3.5" />
          {formatShortDate(task.dueDate)}
        </span>
      ) : null}
      <button
        aria-label={`Mark ${task.title} done`}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line-strong transition disabled:opacity-30"
        disabled={pending}
        onClick={() => onDone(task.id)}
        style={{ color: "var(--status-done)" }}
        type="button"
      >
        <Check className="h-4 w-4" />
      </button>
    </div>
  );
}

function RecentlyCompletedRow({ task }: { task: DashboardTaskSummary }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-line-soft bg-surface-control px-3 py-2.5">
      <BoardIcon
        className="h-4 w-4 shrink-0"
        iconKey={task.boardIconKey}
        style={{ color: task.boardAccentColor ?? getBoardAccentColor(task.boardSlug) }}
      />
      <div className="min-w-0 flex-1">
        <Link
          className="block truncate text-sm font-semibold text-text-primary transition hover:text-brand focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
          href={`/boards/${task.boardSlug}?task=${task.id}`}
        >
          {task.title}
        </Link>
        <p className="truncate text-xs text-text-muted">{task.boardName}</p>
      </div>
      {task.completedAt ? (
        <span
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold"
          style={{ borderColor: "var(--status-done)", color: "var(--status-done)" }}
        >
          <CircleCheck className="h-3.5 w-3.5" />
          {formatShortDate(task.completedAt)}
        </span>
      ) : null}
    </div>
  );
}

function RecentlyCompletedPanel({
  dragHandle,
  tasks,
}: {
  dragHandle?: ReactNode;
  tasks: DashboardTaskSummary[];
}) {
  return (
    <BlueprintCard className="p-5 lg:p-6" surface="flat">
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          {dragHandle}
          <h2 className="blueprint-display text-xl text-text-primary sm:text-2xl">
            Recently Completed
          </h2>
        </div>

        {tasks.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line-soft px-4 py-5 text-center text-sm text-text-muted">
            Nothing completed in the last 7 days yet.
          </p>
        ) : (
          <div className="space-y-2">
            {tasks.map((task) => (
              <RecentlyCompletedRow key={task.id} task={task} />
            ))}
          </div>
        )}
      </div>
    </BlueprintCard>
  );
}

function BoardHealthRow({ board }: { board: DashboardSnapshot["boardHealth"][number] }) {
  return (
    <Link
      className="flex items-center justify-between gap-3 rounded-lg border border-line-soft bg-surface-control px-3 py-2.5 transition hover:border-line-strong hover:bg-surface-control-hover focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
      href={`/boards/${board.slug}`}
    >
      <div className="flex min-w-0 items-center gap-3">
        <BoardIcon
          className="h-4 w-4 shrink-0"
          iconKey={board.iconKey}
          style={{ color: board.accentColor ?? getBoardAccentColor(board.slug) }}
        />
        <p className="truncate text-sm font-semibold text-text-primary">{board.name}</p>
      </div>
      <div className="flex shrink-0 items-center gap-3 text-xs font-semibold text-text-muted">
        {board.overdueCount > 0 ? (
          <span className="text-danger">{board.overdueCount} overdue</span>
        ) : null}
        <span>{board.openCount} open</span>
      </div>
    </Link>
  );
}

function BoardHealthPanel({
  boards,
  dragHandle,
}: {
  boards: DashboardSnapshot["boardHealth"];
  dragHandle?: ReactNode;
}) {
  return (
    <BlueprintCard className="p-5 lg:p-6" surface="flat">
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          {dragHandle}
          <h2 className="blueprint-display text-xl text-text-primary sm:text-2xl">Board Health</h2>
        </div>
        {boards.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line-soft px-4 py-5 text-center text-sm text-text-muted">
            Every board is caught up.
          </p>
        ) : (
          <div className="space-y-2">
            {boards.map((board) => (
              <BoardHealthRow board={board} key={board.slug} />
            ))}
          </div>
        )}
      </div>
    </BlueprintCard>
  );
}

function ActiveTokenRow({ token }: { token: DashboardSnapshot["activeTokens"][number] }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-line-soft bg-surface-control px-3 py-2.5">
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="truncate text-sm font-semibold text-text-primary">{token.label}</p>
        <div className="flex flex-wrap gap-1.5">
          {token.scopes.map((scope) => (
            <span className={scopeClassName} key={scope}>
              {apiTokenScopeLabels[scope]}
            </span>
          ))}
        </div>
      </div>
      <p className="shrink-0 text-xs font-semibold text-text-muted">
        {token.lastUsedAt ? `Used ${formatShortDate(token.lastUsedAt)}` : "Never used"}
      </p>
    </div>
  );
}

function ActiveTokensPanel({
  dragHandle,
  tokens,
}: {
  dragHandle?: ReactNode;
  tokens: DashboardSnapshot["activeTokens"];
}) {
  return (
    <BlueprintCard className="p-5 lg:p-6" surface="flat">
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {dragHandle}
            <h2 className="blueprint-display text-xl text-text-primary sm:text-2xl">Active Tokens</h2>
          </div>
          <Link
            className="text-xs font-semibold text-brand transition hover:text-brand-strong"
            href="/admin/api-tokens"
          >
            Manage
          </Link>
        </div>
        {tokens.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line-soft px-4 py-5 text-center text-sm text-text-muted">
            No active API tokens yet.
          </p>
        ) : (
          <div className="space-y-2">
            {tokens.map((token) => (
              <ActiveTokenRow key={token.id} token={token} />
            ))}
          </div>
        )}
      </div>
    </BlueprintCard>
  );
}

function StaleTaskRow({
  onDone,
  pending,
  task,
}: {
  onDone: (taskId: string) => void;
  pending: boolean;
  task: DashboardTaskSummary;
}) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-line-soft bg-surface-control px-3 py-2.5">
      <BoardIcon
        className="h-4 w-4 shrink-0"
        iconKey={task.boardIconKey}
        style={{ color: task.boardAccentColor ?? getBoardAccentColor(task.boardSlug) }}
      />
      <div className="min-w-0 flex-1">
        <Link
          className="block truncate text-sm font-semibold text-text-primary transition hover:text-brand focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
          href={`/boards/${task.boardSlug}?task=${task.id}`}
        >
          {task.title}
        </Link>
        <p className="truncate text-xs text-text-muted">
          {task.boardName} · Last touched {formatShortDate(task.updatedAt)}
        </p>
      </div>
      <button
        aria-label={`Mark ${task.title} done`}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line-strong transition disabled:opacity-30"
        disabled={pending}
        onClick={() => onDone(task.id)}
        style={{ color: "var(--status-done)" }}
        type="button"
      >
        <Check className="h-4 w-4" />
      </button>
    </div>
  );
}

function NeedsAttentionPanel({
  dragHandle,
  tasks,
}: {
  dragHandle?: ReactNode;
  tasks: DashboardTaskSummary[];
}) {
  const router = useRouter();
  const showDoneUndo = useDoneUndo();
  const [items, setItems] = useState(tasks);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function markDone(taskId: string) {
    const previous = items;
    setItems((current) => current.filter((task) => task.id !== taskId));
    setPending(true);
    setError(null);

    try {
      const response = await appFetch(`/api/tasks/${taskId}/done`, {
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });

      if (!response.ok) {
        throw new Error("Unable to mark the task done.");
      }

      showDoneUndo(previous.find((task) => task.id === taskId)!, () => {
        setItems((current) => restoreTask(current, previous, taskId));
      }, true);
      router.refresh();
    } catch (err) {
      setItems(previous);
      /* v8 ignore next */
      setError(err instanceof Error ? err.message : "Unable to mark the task done.");
    } finally {
      setPending(false);
    }
  }

  return (
    <BlueprintCard className="p-5 lg:p-6" surface="flat">
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {dragHandle}
            <h2 className="blueprint-display text-xl text-text-primary sm:text-2xl">
              Needs Attention
            </h2>
          </div>
          <span className="blueprint-eyebrow">14+ days untouched</span>
        </div>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
        {items.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line-soft px-4 py-5 text-center text-sm text-text-muted">
            Nothing&apos;s been sitting untouched — you&apos;re on top of it.
          </p>
        ) : (
          <div className="space-y-2">
            {items.map((task) => (
              <StaleTaskRow key={task.id} onDone={markDone} pending={pending} task={task} />
            ))}
          </div>
        )}
      </div>
    </BlueprintCard>
  );
}

function OverdueDueSoonPanel({
  dragHandle,
  overdueTasks,
  dueTodayTasks,
  dueSoonTasks,
  overdueCount,
  dueTodayCount,
  dueSoonCount,
}: {
  dragHandle?: ReactNode;
  overdueTasks: DashboardTaskSummary[];
  dueTodayTasks: DashboardTaskSummary[];
  dueSoonTasks: DashboardTaskSummary[];
  overdueCount: number;
  dueTodayCount: number;
  dueSoonCount: number;
}) {
  const router = useRouter();
  const showDoneUndo = useDoneUndo();
  const [overdueItems, setOverdueItems] = useState(overdueTasks);
  const [dueTodayItems, setDueTodayItems] = useState(dueTodayTasks);
  const [dueSoonItems, setDueSoonItems] = useState(dueSoonTasks);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const overdueTotal = overdueCount - (overdueTasks.length - overdueItems.length);
  const dueTodayTotal = dueTodayCount - (dueTodayTasks.length - dueTodayItems.length);
  const dueSoonTotal = dueSoonCount - (dueSoonTasks.length - dueSoonItems.length);

  async function markDone(taskId: string) {
    const previousOverdue = overdueItems;
    const previousDueToday = dueTodayItems;
    const previousDueSoon = dueSoonItems;
    setOverdueItems((current) => current.filter((task) => task.id !== taskId));
    setDueTodayItems((current) => current.filter((task) => task.id !== taskId));
    setDueSoonItems((current) => current.filter((task) => task.id !== taskId));
    setPending(true);
    setError(null);

    try {
      const response = await appFetch(`/api/tasks/${taskId}/done`, {
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });

      if (!response.ok) {
        throw new Error("Unable to mark the task done.");
      }

      showDoneUndo([...previousOverdue, ...previousDueToday, ...previousDueSoon].find((task) => task.id === taskId)!, () => {
        if (previousOverdue.some((task) => task.id === taskId)) setOverdueItems((current) => restoreTask(current, previousOverdue, taskId));
        if (previousDueToday.some((task) => task.id === taskId)) setDueTodayItems((current) => restoreTask(current, previousDueToday, taskId));
        if (previousDueSoon.some((task) => task.id === taskId)) setDueSoonItems((current) => restoreTask(current, previousDueSoon, taskId));
      });
      router.refresh();
    } catch (err) {
      setOverdueItems(previousOverdue);
      setDueTodayItems(previousDueToday);
      setDueSoonItems(previousDueSoon);
      /* v8 ignore next */
      setError(err instanceof Error ? err.message : "Unable to mark the task done.");
    } finally {
      setPending(false);
    }
  }

  return (
    <BlueprintCard className="p-5 lg:p-6" surface="flat">
      <div className="space-y-6">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {dragHandle}
              <h2 className="blueprint-display text-xl text-text-primary sm:text-2xl">Overdue</h2>
            </div>
            <span className="blueprint-eyebrow">{overdueTotal}</span>
          </div>
          {error ? <p className="text-sm text-danger">{error}</p> : null}
          {overdueItems.length === 0 ? (
            <p className="rounded-lg border border-dashed border-line-soft px-4 py-5 text-center text-sm text-text-muted">
              Nothing overdue — nice work.
            </p>
          ) : (
            <div className="space-y-2">
              {overdueItems.map((task) => (
                <DueTaskRow
                  key={task.id}
                  onDone={markDone}
                  pending={pending}
                  task={task}
                  tone="overdue"
                />
              ))}
            </div>
          )}
          {overdueTotal > overdueItems.length ? (
            <p className="text-sm text-text-muted">+{overdueTotal - overdueItems.length} more</p>
          ) : null}
        </div>

        <div className="space-y-3 border-t border-line-soft pt-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="blueprint-display text-xl text-text-primary sm:text-2xl">Due Today</h2>
            <span className="blueprint-eyebrow">{dueTodayTotal}</span>
          </div>
          {dueTodayItems.length === 0 ? (
            <p className="rounded-lg border border-dashed border-line-soft px-4 py-5 text-center text-sm text-text-muted">
              Nothing due today.
            </p>
          ) : (
            <div className="space-y-2">
              {dueTodayItems.map((task) => (
                <DueTaskRow
                  key={task.id}
                  onDone={markDone}
                  pending={pending}
                  task={task}
                  tone="due-today"
                />
              ))}
            </div>
          )}
          {dueTodayTotal > dueTodayItems.length ? (
            <p className="text-sm text-text-muted">+{dueTodayTotal - dueTodayItems.length} more</p>
          ) : null}
        </div>

        <div className="space-y-3 border-t border-line-soft pt-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="blueprint-display text-xl text-text-primary sm:text-2xl">Due Soon</h2>
            <span className="blueprint-eyebrow">{dueSoonTotal}</span>
          </div>
          {dueSoonItems.length === 0 ? (
            <p className="rounded-lg border border-dashed border-line-soft px-4 py-5 text-center text-sm text-text-muted">
              Nothing due in the next 3 days.
            </p>
          ) : (
            <div className="space-y-2">
              {dueSoonItems.map((task) => (
                <DueTaskRow
                  key={task.id}
                  onDone={markDone}
                  pending={pending}
                  task={task}
                  tone="due-soon"
                />
              ))}
            </div>
          )}
          {dueSoonTotal > dueSoonItems.length ? (
            <p className="text-sm text-text-muted">+{dueSoonTotal - dueSoonItems.length} more</p>
          ) : null}
        </div>
      </div>
    </BlueprintCard>
  );
}

const dayInMs = 24 * 60 * 60 * 1000;

function ThisWeekPanel({
  today: todayDate,
  dragHandle,
  weekDayCounts,
}: {
  dragHandle?: ReactNode;
  weekDayCounts: number[];
  today: string;
}) {
  const today = new Date(`${todayDate}T00:00:00Z`);
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today.getTime() + index * dayInMs);
    const count = weekDayCounts[index];

    return { date, count };
  });
  const maxCount = Math.max(1, ...days.map((day) => day.count));
  const hasAnyDue = days.some((day) => day.count > 0);

  return (
    <BlueprintCard className="p-5 lg:p-6" surface="flat">
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          {dragHandle}
          <h2 className="blueprint-display text-xl text-text-primary sm:text-2xl">This Week</h2>
        </div>

        {hasAnyDue ? (
          <div className="grid grid-cols-7 gap-2">
            {days.map((day, index) => {
              const label =
                index === 0
                  ? "Today"
                  : new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(
                      day.date,
                    );

              return (
                <div
                  aria-label={`${label}: ${day.count} due`}
                  className="flex flex-col items-center gap-1.5"
                  key={day.date.toISOString()}
                >
                  <span className="text-2xs font-semibold uppercase tracking-wide text-text-muted">
                    {label}
                  </span>
                  <div
                    className={cn(
                      "flex h-16 w-full items-end justify-center rounded-md border bg-surface-control",
                      index === 0 ? "border-brand" : "border-line-soft",
                    )}
                  >
                    {day.count > 0 ? (
                      <div
                        className="blueprint-fill w-full rounded-md"
                        style={{ height: `${Math.max((day.count / maxCount) * 100, 18)}%` }}
                      />
                    ) : null}
                  </div>
                  <span className="text-sm font-semibold text-text-primary">{day.count}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-line-soft px-4 py-5 text-center text-sm text-text-muted">
            Nothing on the calendar this week.
          </p>
        )}
      </div>
    </BlueprintCard>
  );
}

function SortableSection({
  id,
  label,
  children,
}: {
  id: DashboardSectionId;
  label: string;
  children: (dragHandle: ReactNode) => ReactNode;
}) {
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  const dragHandle = (
    <button
      aria-label={`Reorder ${label} section`}
      className="flex h-6 w-6 shrink-0 cursor-grab items-center justify-center text-text-muted active:cursor-grabbing"
      ref={setActivatorNodeRef}
      type="button"
      {...attributes}
      {...listeners}
    >
      <GripVertical className="h-4 w-4" />
    </button>
  );

  return (
    <div
      className={cn(isDragging && "opacity-60")}
      data-dashboard-section={id}
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      {children(dragHandle)}
    </div>
  );
}

const dashboardColumnIds = ["left", "right"] as const;

// Pointer collisions must stay inside a target; closestCenter alone accepts outside drops.
const dashboardSectionCollision: CollisionDetection = (args) => {
  const pointer = args.pointerCoordinates;
  const hits = pointer ? pointerWithin(args) : rectIntersection(args);
  const cards = hits.filter(({ id }) => id !== "left" && id !== "right");
  if (cards.length || !pointer || !hits.length) return cards.length ? cards : hits;
  // The pointer is in a column but on no card: in the gap between two cards, or below the last one.
  // A gap resolves to the nearest card of that column; below the last card stays a drop on the column (the end).
  const inColumn = args.droppableContainers.flatMap(({ id }) => {
    const box = args.droppableRects.get(id);
    return box && id !== "left" && id !== "right" && box.left <= pointer.x && pointer.x <= box.right ? [{ id, box }] : [];
  });
  if (inColumn.every(({ box }) => box.bottom < pointer.y)) return hits;
  const nearest = inColumn.reduce((best, card) =>
    Math.abs(card.box.top + card.box.height / 2 - pointer.y) < Math.abs(best.box.top + best.box.height / 2 - pointer.y) ? card : best);
  return [{ id: nearest.id }];
};

function DashboardColumn({ column, items, dragging, children }: {
  column: DashboardSectionColumn;
  items: DashboardSectionId[];
  dragging: boolean;
  children: ReactNode;
}) {
  const { setNodeRef } = useDroppable({ id: column });
  return (
    <div ref={setNodeRef} data-dashboard-column={column}
      className={cn("flex min-w-0 flex-col gap-6", dragging && "pb-6",
        dragging && items.length === 0 && "min-h-24 rounded-xl border border-dashed border-line-strong")}>
      <SortableContext id={column} items={items} strategy={verticalListSortingStrategy}>
        {children}
      </SortableContext>
    </div>
  );
}

function DashboardSections({ data, isAdmin }: { data: DashboardSnapshot; isAdmin: boolean }) {
  const [columns, setColumns] = useState(DASHBOARD_SECTION_COLUMNS_DEFAULT);
  const [dragging, setDragging] = useState(false);
  const personalTasks = useMemo(
    () => data.inProgressTasks.filter((task) => task.boardGroup !== "WORK"),
    [data.inProgressTasks],
  );
  const workTasks = useMemo(
    () => data.inProgressTasks.filter((task) => task.boardGroup === "WORK"),
    [data.inProgressTasks],
  );
  const overdueDueSoonPanelKey = getTaskListKey([
    ...data.overdueTasks,
    ...data.dueTodayTasks,
    ...data.dueSoonTasks,
  ]);
  const [restoredStaleTasks, setRestoredStaleTasks] = useState<DashboardTaskSummary[]>([]);
  const staleTasks = Array.from(new Map(
    [...restoredStaleTasks, ...data.staleTasks].map((task) => [task.id, task]),
  ).values());
  const staleTasksPanelKey = getTaskListKey(staleTasks);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    const stored = readDashboardSectionColumns();
    queueMicrotask(() => setColumns(stored));
  }, []);

  function handleDragEnd({ active, over }: DragEndEvent) {
    setDragging(false);
    if (!over || active.id === over.id) return;
    const id = active.id as DashboardSectionId;
    const column = dashboardColumnIds.find((key) => key === over.id || columns[key].includes(over.id as DashboardSectionId));
    if (!column) return;
    const index = over.id === column ? columns[column].length : columns[column].indexOf(over.id as DashboardSectionId);
    const next = moveDashboardSection(columns, id, column, index);
    if (next === columns) return;
    setColumns(next);
    writeDashboardSectionColumns(next);
  }

  const sections = (
    <DndContext
      collisionDetection={dashboardSectionCollision}
      id="dashboard-sections"
      onDragStart={() => setDragging(true)}
      onDragCancel={() => setDragging(false)}
      onDragEnd={handleDragEnd}
      sensors={sensors}
    >
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
        {dashboardColumnIds.map((column) => {
          const visible = columns[column].filter((id) => isAdmin || id !== "active-tokens");
          return <DashboardColumn key={column} column={column} items={visible} dragging={dragging}>
          {visible.map((id) => {
            if (id === "focus") {
              return (
                <SortableSection id="focus" key="focus" label="Focus">
                  {(handle) => <FocusPanel
                    key={JSON.stringify([data.focusTasks, data.focusDoneTodayTasks])}
                    tasks={data.focusTasks} doneTasks={data.focusDoneTodayTasks} dragHandle={handle} />}
                </SortableSection>
              );
            }
            if (id === "snapshot") {
              return (
                <SortableSection id="snapshot" key="snapshot" label="Snapshot">
                  {(handle) => <SnapshotPanel data={data} dragHandle={handle} />}
                </SortableSection>
              );
            }

            if (id === "overdue-due-soon") {
              return (
                <SortableSection
                  id="overdue-due-soon"
                  key="overdue-due-soon"
                  label="Overdue & Due Soon"
                >
                  {(handle) => (
                    <OverdueDueSoonPanel
                      dragHandle={handle}
                      overdueCount={data.overdueCount}
                      dueTodayCount={data.dueTodayCount}
                      dueSoonCount={data.dueSoonCount}
                      dueSoonTasks={data.dueSoonTasks}
                      dueTodayTasks={data.dueTodayTasks}
                      key={overdueDueSoonPanelKey}
                      overdueTasks={data.overdueTasks}
                    />
                  )}
                </SortableSection>
              );
            }

            if (id === "this-week") {
              return (
                <SortableSection id="this-week" key="this-week" label="This Week">
                  {(handle) => <ThisWeekPanel dragHandle={handle} weekDayCounts={data.weekDayCounts} today={data.today} />}
                </SortableSection>
              );
            }

            if (id === "recently-completed") {
              return (
                <SortableSection
                  id="recently-completed"
                  key="recently-completed"
                  label="Recently Completed"
                >
                  {(handle) => (
                    <RecentlyCompletedPanel
                      dragHandle={handle}
                      tasks={data.recentlyCompletedTasks}
                    />
                  )}
                </SortableSection>
              );
            }

            if (id === "needs-attention") {
              return (
                <SortableSection id="needs-attention" key="needs-attention" label="Needs Attention">
                  {(handle) => (
                    <NeedsAttentionPanel
                      dragHandle={handle}
                      key={staleTasksPanelKey}
                      tasks={staleTasks}
                    />
                  )}
                </SortableSection>
              );
            }

            if (id === "board-health") {
              return (
                <SortableSection id="board-health" key="board-health" label="Board Health">
                  {(handle) => <BoardHealthPanel boards={data.boardHealth} dragHandle={handle} />}
                </SortableSection>
              );
            }

            if (id === "active-tokens") {
              return (
                <SortableSection id="active-tokens" key="active-tokens" label="Active Tokens">
                  {(handle) => <ActiveTokensPanel dragHandle={handle} tokens={data.activeTokens} />}
                </SortableSection>
              );
            }

            if (id === "in-progress-personal") {
              return (
                <SortableSection id="in-progress-personal" key="in-progress-personal" label="Personal Tasks - In Progress">
                  {(handle) => (
                    <InProgressPanel
                      dragHandle={handle}
                      title="Personal Tasks - In Progress"
                      dndId="dashboard-in-progress-personal"
                      tasks={personalTasks}
                    />
                  )}
                </SortableSection>
              );
            }

            /* v8 ignore if */
            if (id === "in-progress-work") {
              return (
                <SortableSection id="in-progress-work" key="in-progress-work" label="Work Tasks - In Progress">
                  {(handle) => (
                    <InProgressPanel
                      dragHandle={handle}
                      title="Work Tasks - In Progress"
                      dndId="dashboard-in-progress-work"
                      tasks={workTasks}
                    />
                  )}
                </SortableSection>
              );
            }

            /* v8 ignore next */
            return null;
          })}
          </DashboardColumn>;
        })}
      </div>
    </DndContext>
  );

  return <DoneUndoContext.Provider value={setRestoredStaleTasks}>{sections}</DoneUndoContext.Provider>;
}

export function DashboardOverview({
  data,
  isAdmin = false,
}: {
  data: DashboardSnapshot;
  isAdmin?: boolean;
}) {
  const isEmpty = data.totalTaskCount === 0;

  return (
    <div className="fade-up space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <PageTitle eyebrow="Overview" title="Dashboard" />
        {!isEmpty ? <NewTaskMenu boards={data.boardBreakdown} /> : null}
      </div>

      {isEmpty ? (
        <BlueprintCard className="p-8 text-center sm:p-12">
          <div className="mx-auto max-w-md space-y-5">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-lg border border-line-strong bg-surface-control">
              <Sparkles className="h-6 w-6 text-brand" />
            </div>
            <div className="space-y-2">
              <h2 className="blueprint-display text-3xl text-text-primary">
                Your blueprint is blank
              </h2>
              <p className="text-base text-text-muted">
                Sketch your first task on a board and your dashboard will fill in from there.
              </p>
            </div>
            {data.boardBreakdown.length > 0 ? (
              <NewTaskMenu boards={data.boardBreakdown} />
            ) : null}
          </div>
        </BlueprintCard>
      ) : (
        <DashboardSections data={data} isAdmin={isAdmin} />
      )}
    </div>
  );
}
