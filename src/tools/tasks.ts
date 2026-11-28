import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import type { ClientName } from '../http/clients.js';
import type { PolicyClient } from '../http/policy.js';
import { registerTool } from '../mcp/register.js';
import type { RoutineName, ScheduledTask, SideEffect } from '../types.js';

const ROUTINES = ['connection_review', 'reply_review', 'follow_up_review', 'daily_briefing', 'draft_generation'] as const satisfies readonly RoutineName[];
const SIDE_EFFECTS = ['marks_thread_read'] as const satisfies readonly SideEffect[];

const SCOPE = 'Routines are read and draft only: they never send a message or connection request. The scheduler runs only in the central `serve` process; over stdio these tools are registered but nothing runs.';

const taskView = (task: ScheduledTask) => ({
  ...task,
  ...(task.sideEffects.includes('marks_thread_read')
    ? { warning: 'This routine opens LinkedIn threads, which can mark them as read on LinkedIn.' }
    : {}),
});

/**
 * `opts.client` is the calling HTTP client and becomes the task's `createdBy`. With no client
 * (the stdio entrypoint, which has a single local owner) tasks are recorded as 'claude'.
 */
export function registerTaskTools(server: McpServer, deps: Deps, opts: { client?: PolicyClient } = {}): void {
  // The agent profile never registers create_scheduled_task, so 'agent' never reaches a task row.
  const createdBy: ClientName = opts.client === undefined || opts.client === 'agent' ? 'claude' : opts.client;

  registerTool(
    server, deps, 'create_scheduled_task',
    `Schedule a routine to run daily: ${ROUTINES.join(', ')}. ${SCOPE} The response echoes the task with its sideEffects and nextRunAt. reply_review needs acknowledgeSideEffects ["marks_thread_read"] because opening a thread can mark it read on LinkedIn. The task is recorded as created by the calling client.`,
    z.object({
      routine: z.enum(ROUTINES),
      schedule: z.object({
        kind: z.literal('daily'),
        hour: z.number().int().min(0).max(23),
        minute: z.number().int().min(0).max(59),
        weekdaysOnly: z.boolean().optional(),
      }),
      acknowledgeSideEffects: z.array(z.enum(SIDE_EFFECTS)).optional(),
    }),
    async (d, input) => {
      const task = d.store.createTask({
        routine: input.routine,
        schedule: {
          kind: 'daily', hour: input.schedule.hour, minute: input.schedule.minute,
          ...(input.schedule.weekdaysOnly === undefined ? {} : { weekdaysOnly: input.schedule.weekdaysOnly }),
        },
        acknowledgedSideEffects: input.acknowledgeSideEffects ?? [],
        createdBy,
      });
      return { task: taskView(task) };
    },
  );

  registerTool(
    server, deps, 'list_scheduled_tasks',
    `List scheduled tasks, optionally with each task's latest 5 runs. ${SCOPE}`,
    z.object({ includeRuns: z.boolean().optional() }),
    async (d, input) => {
      const tasks = d.store.listTasks();
      const runs = input.includeRuns ? d.store.raw().taskRuns : [];
      return {
        tasks: tasks.map((task) => ({
          ...taskView(task),
          ...(input.includeRuns
            ? { runs: runs.filter((run) => run.taskId === task.id).sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 5) }
            : {}),
        })),
      };
    },
  );

  registerTool(
    server, deps, 'cancel_scheduled_task',
    `Disable a scheduled task so it no longer runs. Its run history is kept. ${SCOPE}`,
    z.object({ id: z.string().min(1) }),
    async (d, input) => ({ task: taskView(d.store.cancelTask(input.id)) }),
  );

  registerTool(
    server, deps, 'delete_scheduled_task',
    `Delete a scheduled task and its run history for good. Use cancel_scheduled_task to keep the history. Refused while the task is running. ${SCOPE}`,
    z.object({ id: z.string().min(1) }),
    async (d, input) => ({ deleted: taskView(d.store.deleteTask(input.id)) }),
  );

  registerTool(
    server, deps, 'list_notifications',
    'List review-needed notifications written by scheduled routines, newest first.',
    z.object({ unreadOnly: z.boolean().optional() }),
    async (d, input) => ({
      notifications: [...d.store.listNotifications(input.unreadOnly === undefined ? {} : { unreadOnly: input.unreadOnly })]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    }),
  );

  registerTool(
    server, deps, 'mark_notification',
    'Mark a notification read or dismissed. Nothing is sent to LinkedIn.',
    z.object({ id: z.string().min(1), state: z.enum(['read', 'dismissed']) }),
    async (d, input) => ({ notification: d.store.markNotification(input.id, input.state) }),
  );
}
