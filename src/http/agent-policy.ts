/**
 * What the in-dashboard chat agent may do with each MCP tool. The agent is draft-only:
 * it can read, prepare drafts, and edit local records, but never sends, publishes,
 * changes settings or schedules, moves data in or out, or captures media.
 *
 * `denied` names are the ones the agent profile never registers (see policy.ts).
 * A test checks every registered tool appears here, so a new tool must be classified.
 */
export type ToolKind = 'read' | 'draft' | 'write' | 'browser' | 'denied';

const KINDS: Record<ToolKind, readonly string[]> = {
  read: [
    'get_apply_profile', 'get_campaign', 'get_job', 'get_my_profile', 'get_outreach_context', 'get_outreach_stats',
    'get_person', 'get_settings', 'get_today', 'is_ready', 'list_apply_applications', 'list_apply_draft_requests', 'list_approvals',
    'list_apply_queue', 'list_campaigns', 'list_connections', 'list_jobs', 'list_notifications', 'list_scheduled_tasks', 'list_targets',
    'list_variants', 'mcp_status',
  ],
  draft: [
    'prepare_message', 'prepare_follow_up', 'prepare_connection_request', 'prepare_connection_requests',
    'save_variant',
  ],
  write: [
    'add_applied_job', 'add_campaign_for_job', 'add_job_for_campaign', 'archive_campaign',
    'cancel_approval', 'clear_accepted_connection', 'clear_follow_up', 'clear_today_item',
    'create_campaign', 'create_campaign_from_job', 'queue_for_apply', 'enqueue_apply_draft_request', 'fail_apply_draft', 'log_reply', 'mark_notification', 'rate_thread',
    'record_submission', 'remove_from_apply_queue', 'resolve_apply_draft', 'resolve_unknown', 'restore_job', 'save_apply_application',
    'save_discovered_job', 'save_job_description', 'save_my_profile', 'score_job_fit', 'set_job_status', 'set_person_note',
    'snooze_person', 'unarchive_campaign', 'unsnooze_person', 'update_campaign', 'upsert_apply_profile',
  ],
  browser: [
    'check_accepted_connections', 'check_inbox', 'check_replies', 'refresh_people', 'search_jobs',
    'search_people',
  ],
  denied: [
    'auth_status', 'cancel_scheduled_task', 'capture_media', 'clear_message_draft', 'close_overlay', 'create_scheduled_task', 'set_message_draft',
    'delete_scheduled_task', 'export_data', 'import_data', 'record_humanized',
    'send_connection_request', 'send_message', 'update_settings',
  ],
};

export const AGENT_TOOL_KINDS: Readonly<Record<string, ToolKind>> = Object.freeze(
  Object.fromEntries(
    (Object.entries(KINDS) as Array<[ToolKind, readonly string[]]>).flatMap(([kind, names]) =>
      names.map((name) => [name, kind] as const),
    ),
  ),
);

export function toolKind(name: string): ToolKind | undefined {
  return Object.hasOwn(AGENT_TOOL_KINDS, name) ? AGENT_TOOL_KINDS[name] : undefined;
}
