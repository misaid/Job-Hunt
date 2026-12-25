import path from 'node:path';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import { Store } from '../../src/store/repository.js';

/**
 * Fake data for the review screenshots. Every name, company and message here is invented, and the
 * data lives in a throwaway directory: nothing reads a real data dir or touches LinkedIn.
 */
export function openStore(dataDir: string): Store {
  return new Store({ stateFile: new SqliteStateStore(path.join(dataDir, 'state.db')), now: () => new Date() });
}

const breakdown = (total: number) => ({
  functionRelevance: Math.round(total * 0.5), persona: Math.round(total * 0.3), personaKind: 'peer' as const,
  degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total,
});

const hoursAgo = (h: number): Date => new Date(Date.now() - h * 3_600_000);

export function seedDemo(store: Store): void {
  store.saveProfile({
    headline: 'Data engineer', summary: 'Builds reliable data pipelines.', skills: ['Python', 'SQL', 'Spark', 'Airflow'],
    targetRoles: ['Data Engineer', 'Platform Engineer'], proofPoints: ['Cut a nightly batch from 6h to 40m'],
  });
  store.updateSettings({ timezone: 'UTC', dailyGoalApplied: 5, dailyGoalInvites: 15, dailyGoalMessages: 5 });

  const acme = store.createCampaign({ company: 'Acme Robotics', roleTitle: 'Staff Data Engineer', jobDescription: 'Python, SQL, Spark and Airflow at scale.', appliedAt: hoursAgo(30).toISOString() });
  const globex = store.createCampaign({ company: 'Globex', roleTitle: 'Data Platform Engineer', jobDescription: 'Own the warehouse and its tooling.', appliedAt: hoursAgo(80).toISOString() });
  const initech = store.createCampaign({ company: 'Initech', roleTitle: 'Analytics Engineer', jobDescription: 'dbt and SQL.' });
  const umbrella = store.createCampaign({ company: 'Umbrella Labs', roleTitle: 'ML Engineer', jobDescription: 'Feature pipelines.' });
  store.archiveCampaign(umbrella.id);

  const person = (slug: string, name: string, headline: string, company: string, degree: 1 | 2, connected: boolean) => {
    const p = store.upsertPerson({ profileSlug: slug, name, headline, company, profileUrl: `https://www.linkedin.com/in/${slug}/`, degree });
    if (connected) store.setPersonRelationship(p.id, 'connected', 1);
    return p;
  };
  const dana = person('dana-reed', 'Dana Reed', 'Engineering Manager, Data', 'Acme Robotics', 1, true);
  const sam = person('sam-ortiz', 'Sam Ortiz', 'Staff Engineer', 'Acme Robotics', 1, true);
  const priya = person('priya-nair', 'Priya Nair', 'Recruiter', 'Globex', 1, true);
  const lee = person('lee-chen', 'Lee Chen', 'Head of Analytics', 'Initech', 1, true);
  const maya = person('maya-ito', 'Maya Ito', 'Senior Data Engineer', 'Acme Robotics', 2, false);
  const omar = person('omar-haddad', 'Omar Haddad', 'Data Platform Lead', 'Globex', 2, false);

  const target = (campaignId: string, p: { id: string }, score: number, status: 'new' | 'requested' | 'connected' | 'messaged' = 'new') => {
    store.upsertTarget(campaignId, p.id, score, breakdown(score));
    if (status !== 'new') store.updateTargetStatus(campaignId, p.id, status);
  };
  target(acme.id, dana, 82, 'messaged');
  target(acme.id, sam, 74, 'messaged');
  target(acme.id, maya, 66, 'requested');
  target(globex.id, priya, 71, 'connected');
  target(globex.id, omar, 63);
  target(initech.id, lee, 69, 'new');

  const at = (h: number) => hoursAgo(h);
  // Dana and Sam were messaged, then replied: they are waiting on you.
  for (const [p, c, sent, reply] of [[dana, acme, 'Hi Dana, I applied for the Staff Data Engineer role and loved your talk on lineage. Could I ask how the team works?', 'Thanks for reaching out. Happy to chat: what time works for you this week?'], [sam, acme, 'Hi Sam, quick question about how the platform team splits on-call.', 'Good question, it rotates weekly. Want me to walk you through it?']] as const) {
    store.appendInteraction({ type: 'invite_sent', personId: p.id, campaignId: c.id, at: at(70) });
    store.appendInteraction({ type: 'accept_detected', personId: p.id, campaignId: c.id, at: at(60) });
    store.appendInteraction({ type: 'message_sent', personId: p.id, campaignId: c.id, text: sent, at: at(50) });
    store.appendInteraction({ type: 'reply_detected', personId: p.id, campaignId: c.id, text: reply, at: at(5) });
  }
  store.appendInteraction({ type: 'invite_sent', personId: priya.id, campaignId: globex.id, at: at(40) });
  store.appendInteraction({ type: 'accept_detected', personId: priya.id, campaignId: globex.id, at: at(8) });
  store.appendInteraction({ type: 'invite_sent', personId: maya.id, campaignId: acme.id, at: at(20) });
  store.appendInteraction({ type: 'message_prepared', personId: lee.id, campaignId: initech.id, text: 'Hi Lee, I saw Initech is hiring analytics engineers and wanted to say hello.', at: at(3) });

  // Send history spread over the week for the heatmap and the pacing bars.
  for (let i = 0; i < 16; i += 1) {
    store.appendInteraction({ type: i % 4 === 3 ? 'message_sent' : 'invite_sent', personId: omar.id, campaignId: globex.id, at: new Date(Date.now() - ((i * 9 + 4) % 160) * 3_600_000) });
  }

  const job = (title: string, company: string, status: 'applied' | 'phone_screen' | 'onsite' | 'offer' | 'skipped') => {
    const j = store.addAppliedJob({ title, company, location: 'Remote' });
    if (status !== 'applied') store.setJobStatus(j.id, status);
    return j;
  };
  const hooli = job('Data Engineer', 'Hooli', 'applied');
  const piper = job('Analytics Engineer', 'Pied Piper', 'applied');
  // Two applications of different ages, so the board shows both a fresh card and one that has gone quiet.
  store.update((doc) => {
    for (const [id, daysAgo] of [[hooli.id, 14], [piper.id, 3]] as const) {
      const found = doc.jobs.find((candidate) => candidate.id === id);
      const at = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
      if (found !== undefined) found.history = [{ status: 'applied', at }];
    }
  });
  job('Platform Engineer', 'Stark Industries', 'phone_screen');
  job('Senior Data Engineer', 'Wayne Enterprises', 'onsite');
  job('ML Platform Engineer', 'Cyberdyne', 'offer');
  job('Backend Engineer', 'Soylent', 'skipped');
}
