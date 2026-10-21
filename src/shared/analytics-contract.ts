export interface ScoreBreakdown {
  functionRelevance: number;
  persona: number;
  personaKind: string;
  degreeBonus: number;
  mutualBonus: number;
  unknownTitlePenalty: number;
  total: number;
}

export interface RateGroup {
  key: string;
  sent: number;
  accepted: number;
  replied: number;
  acceptRate: number;
  replyRate: number;
}

export type RateTotals = Omit<RateGroup, 'key'>;

export type GroupBy = 'variant' | 'company' | 'day';

export type FunnelKey = 'discovered' | 'invited' | 'accepted' | 'messaged' | 'replied';

export interface FunnelStep {
  key: FunnelKey;
  label: string;
  count: number;
  /** Percent of the previous step; null on the first step and when the previous step is 0. */
  conversionFromPrevious: number | null;
}

export interface RatePoint extends RateTotals {
  bucket: string;
}

export interface PacingRow {
  kind: 'invite' | 'message';
  label: string;
  today: number;
  week: number;
  dailyCap: number;
  weeklyCap: number | null;
}

export type ScoreParts = Pick<
  ScoreBreakdown,
  'functionRelevance' | 'persona' | 'degreeBonus' | 'mutualBonus' | 'unknownTitlePenalty'
>;

export interface ScoreBucket {
  min: number;
  max: number;
  count: number;
  parts: ScoreParts;
}

export interface ScoreHistogram {
  buckets: ScoreBucket[];
  total: number;
  min: number;
  max: number;
}
