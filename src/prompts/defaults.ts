/**
 * The prompts the owner may edit from Settings. Only wording is editable. Everything the code depends on
 * (untrusted-data fences, the JSON reply contract, the character limits, the placeholder rules, the context
 * packets) stays in the prompt builders and is described in `locked` for the read-only preview.
 */
export const PROMPT_IDS = ['style', 'reply', 'personalize', 'first_message', 'connection_note', 'follow_up'] as const;
export type PromptId = (typeof PROMPT_IDS)[number];

/** The longest edit accepted. */
export const MAX_PROMPT_CHARS = 4000;

export interface PromptMeta {
  id: PromptId;
  title: string;
  /** Where the prompt is used, in a line. */
  usedFor: string;
  defaultText: string;
  /** What the code adds around the editable wording, in plain language. Shown read-only. */
  locked: string;
}

export const PROMPTS: Record<PromptId, PromptMeta> = {
  style: {
    id: 'style',
    title: 'Writing style',
    usedFor: 'Added to every draft below: length, tone and what to avoid.',
    defaultText: 'Keep it short: a few sentences, not a list. Write the way a person types, not a form letter.',
    locked: 'Placed after the prompt\'s own wording in every draft prompt below. The character limits, the no-placeholder and no-bracket rules and the reply format are always added after it and cannot be changed here.',
  },
  reply: {
    id: 'reply',
    title: 'Reply draft',
    usedFor: 'The dashboard\'s "Read thread and draft" button.',
    defaultText: 'Write plainly, in the owner\'s voice, and answer what the person last said.',
    locked: 'The person, company and your profile; the conversation inside <thread> tags, marked as untrusted LinkedIn text; the character limit from your Limits settings; the rules against placeholders and the characters [ ] < > { }; and the JSON reply format with a sentiment.',
  },
  personalize: {
    id: 'personalize',
    title: 'Personalize',
    usedFor: 'The say-hi "Personalize with Claude" button.',
    defaultText: 'Keep the template\'s structure and meaning; change the wording only where it makes the message fit this person. Write plainly, in the first person, in the owner\'s voice. Do not use em dashes.',
    locked: 'The person, company, job and your profile; the saved template and the filled-in message inside <data> tags, marked as untrusted; the character limit from your Limits settings; the rules against placeholders and the characters [ ] < > { }; and the JSON reply format.',
  },
  first_message: {
    id: 'first_message',
    title: 'First message',
    usedFor: 'Scheduled routines and your assistant\'s draft_outreach, for the first message after someone accepts.',
    defaultText: 'Write the first message after acceptance. Reference the actual role and one concrete proof point from the profile. Respect messageMaxChars.',
    locked: 'The approval rules (nothing is sent from a draft), never inventing an employer, a metric or a shared connection, the character limit from your Limits settings, the rules against placeholders and the characters [ ] < > { }, the untrusted-data instruction, and the full person, campaign and profile packet with their profile text and recent posts.',
  },
  connection_note: {
    id: 'connection_note',
    title: 'Connection note',
    usedFor: 'Scheduled routines and your assistant\'s draft_outreach, for the note on a connection request.',
    defaultText: 'Write a connection note using the campaign, the person, and the profile. Respect noteMaxChars. No links, no resume talk, no flattery about "synergy".',
    locked: 'The approval rules (nothing is sent from a draft), never inventing an employer, a metric or a shared connection, the character limit from your Limits settings, the rules against placeholders and the characters [ ] < > { }, the untrusted-data instruction, and the full person, campaign and profile packet with their profile text and recent posts.',
  },
  follow_up: {
    id: 'follow_up',
    title: 'Follow-up',
    usedFor: 'Scheduled routines and your assistant\'s draft_outreach, for a follow-up when there was no reply.',
    defaultText: 'Write a short follow-up that adds one new piece of value. Do not guilt them, do not ask "just checking in". Respect messageMaxChars.',
    locked: 'The approval rules (nothing is sent from a draft), never inventing an employer, a metric or a shared connection, the character limit from your Limits settings, the rules against placeholders and the characters [ ] < > { }, the untrusted-data instruction, and the full person, campaign and profile packet with their profile text and recent posts.',
  },
};
