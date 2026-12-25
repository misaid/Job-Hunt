import type { ApplyApplication, ApplyDraftRequest, ApplyProfile } from '../apply/types.js';
import type {
  Approval, Campaign, CandidateProfile, DraftContextSnapshot, Interaction, Job, MediaRecord, Notification, Person,
  ScheduledTask, Settings, Target, TaskRun, Variant,
} from '../types.js';

export { defaultState } from './migrate.js';

export interface StateDoc {
  version: 4;
  profile: CandidateProfile | null;
  campaigns: Campaign[];
  jobs: Job[];
  people: Person[];
  targets: Target[];
  interactions: Interaction[];
  approvals: Approval[];
  variants: Variant[];
  media: MediaRecord[];
  scheduledTasks: ScheduledTask[];
  taskRuns: TaskRun[];
  notifications: Notification[];
  draftContexts: DraftContextSnapshot[];
  applyProfiles: ApplyProfile[];
  applyApplications: ApplyApplication[];
  applyDraftRequests: ApplyDraftRequest[];
  settings: Settings;
}

/**
 * What the repository needs from the document behind it. `update` serialises read-modify-write
 * across connections and processes, so a writer never saves a stale copy over another's commit.
 */
export interface StateStore {
  doc(): StateDoc;
  update<T>(fn: (doc: StateDoc) => T): T;
  persist(): void;
  backup(label: string): string | null;
}
