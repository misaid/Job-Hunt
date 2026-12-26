/** The field categories the apply copilot recognises. Everything else is `unknown` and stays blank. */
export type ApplyFieldKind =
  | 'first_name' | 'last_name' | 'full_name' | 'email' | 'phone'
  | 'location_city' | 'location_state' | 'location_country' | 'address' | 'postal'
  | 'linkedin' | 'github' | 'portfolio'
  | 'work_auth' | 'sponsorship' | 'availability' | 'salary' | 'yoe' | 'degree' | 'work_mode'
  | 'preferred_name' | 'school' | 'field_of_study' | 'graduation' | 'gpa' | 'current_employer' | 'current_title' | 'how_heard'
  | 'legal_age' | 'office_days' | 'relocate' | 'travel' | 'timezone' | 'language' | 'drivers_license' | 'background_check'
  | 'resume_file' | 'cover_letter_file' | 'cover_letter_text'
  | 'eeo' | 'status_screen' | 'unknown';

/** The single local Apply Profile the copilot fills deterministic fields from. */
export interface ApplyProfile {
  id: 'default';
  fullName?: string; firstName?: string; lastName?: string;
  email?: string; phone?: string;
  city?: string; state?: string; country?: string; address?: string; postal?: string;
  linkedinUrl?: string; githubUrl?: string; portfolioUrl?: string;
  workAuthorization?: string; sponsorship?: string;
  availability?: string; desiredComp?: string; yoe?: string; degree?: string; workMode?: string;
  /** Status answers (citizenship, nationality, clearance) the form's status-screen questions are filled from. */
  preferredName?: string; school?: string; fieldOfStudy?: string; graduationDate?: string; gpa?: string;
  currentEmployer?: string; currentTitle?: string; howHeard?: string; legalAge?: string;
  willingToRelocate?: string; willingToTravel?: string; officeDays?: string; salaryRange?: string;
  timezone?: string; englishLevel?: string; driversLicense?: string; backgroundCheck?: string;
  citizenship?: string; nationality?: string; securityClearance?: string;
  /** Voluntary self-identification answers the user chose to keep locally; the EEO questions are filled from them. */
  gender?: string; race?: string; veteran?: string; disability?: string;
  sexualOrientation?: string; transgender?: string; pronouns?: string;
  updatedAt: string;
}

export type ApplyDraftStatus = 'queued' | 'drafting' | 'needs_review' | 'failed' | 'accepted' | 'cancelled';

/** A narrative field queued for Claude Code to draft and humanize locally. */
export interface ApplyDraftRequest {
  id: string;
  jobId?: string;
  applicationId?: string;
  fieldId: string;
  fieldLabel: string;
  fieldType: string;
  required: boolean;
  maxLength?: number;
  job: { title: string; company: string; url: string; jdSnippet: string };
  context: { profileFacts: string[]; resumeBullets: string[]; coverLetterExcerpt?: string };
  constraints: { factualOnly: true; noInvention: true; humanizeRequired: true; tone: 'concise_human' };
  status: ApplyDraftStatus;
  draft?: string;
  humanized?: boolean;
  needsReview?: boolean;
  /** True when the user accepted text that differs from the drafted (humanized) text. */
  edited?: boolean;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

/** One application being prepared in the copilot. Never submitted automatically. */
export interface ApplyApplication {
  id: string;
  jobId?: string;
  company: string;
  roleTitle: string;
  url: string;
  status: 'drafting' | 'ready_to_review' | 'submitted_manual' | 'skipped';
  resumePath?: string;
  coverLetterPath?: string;
  answers: Array<{
    fieldId: string;
    label: string;
    value: string;
    source: 'deterministic' | 'draft' | 'manual' | 'existing_cover_letter';
    needsReview: boolean;
  }>;
  knockoutWarnings: string[];
  createdAt: string;
  updatedAt: string;
}
