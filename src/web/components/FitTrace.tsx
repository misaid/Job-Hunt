import { useEffect, useId, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { fitTone } from '@/lib/board';
import type { JobDetailPayload } from '../../shared/api-contract';

type Fit = NonNullable<JobDetailPayload['fit']>;

const BAR = { mint: 'bg-mint', sun: 'bg-sun', coral: 'bg-coral', mute: 'bg-line' } as const;
const INK = { mint: 'text-mint-ink', sun: 'text-sun-ink', coral: 'text-coral-ink', mute: 'text-ink-muted' } as const;
const chip = 'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold';

export interface FitStep { key: 'title' | 'skills' | 'location'; name: string; score: number; max: number; text: string }

/** What each part of the score means, in the words of the rules in domain/fit.ts. Nothing here is guessed: it is read off the stored breakdown. */
export function fitSteps(fit: Fit): FitStep[] {
  const { title, skills, location } = fit.breakdown;
  const titleText = title >= 40 ? 'A role you are targeting is in the title.' : title >= 20 ? 'No target role in the title, but one of your skills is.' : title === 0 ? 'Neither a target role nor one of your skills is in the title.' : `${title} of 40 points for the title.`;
  const known = fit.matchedSkills.length + fit.missingSkills.length;
  const skillsText = known === 0 ? `${skills} of 50 points for skills.` : `${fit.matchedSkills.length} of ${known} skills from your profile appear in the description.`;
  const locationText = location >= 10 ? 'The location matches what you are looking for.' : location === 0 ? 'The location does not match what you are looking for.' : `${location} of 10 points for the location.`;
  const steps: FitStep[] = [{ key: 'title', name: 'Title', score: title, max: 40, text: titleText }];
  if (!fit.partial) steps.push({ key: 'skills', name: 'Skills', score: skills, max: 50, text: skillsText });
  steps.push({ key: 'location', name: 'Location', score: location, max: 10, text: locationText });
  return steps;
}

/**
 * A collapsed-by-default trace of how the fit number was reached, one step per scored part. The content mounts the first time it is
 * opened, so a closed trace adds no text to the panel. Renders nothing when there is no fit. `defaultOpen` is for tests and stories.
 */
export function FitTrace({ fit, defaultOpen = false }: { fit: Fit | null; defaultOpen?: boolean }) {
  const id = useId();
  const [wanted, setWanted] = useState(defaultOpen);
  const [mounted, setMounted] = useState(defaultOpen);
  const [shown, setShown] = useState(defaultOpen);

  // Mount first, then flip data-open on the next frame so the row has something to grow from.
  useEffect(() => {
    if (!wanted) { setShown(false); return; }
    setMounted(true);
    if (shown) return;
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, [wanted, shown]);

  if (fit === null) return null;
  const regionId = `${id}-trace`;
  const buttonId = `${id}-toggle`;
  return (
    <div className="mt-5" data-fit-trace>
      <button
        type="button"
        id={buttonId}
        aria-expanded={wanted}
        aria-controls={regionId}
        onClick={() => setWanted((value) => !value)}
        className="inline-flex items-center gap-1.5 rounded-lg text-sm font-extrabold text-ink hover:text-violet-ink pointer-coarse:min-h-11"
      >
        How this fit was scored
        <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform duration-200 ease-out ${wanted ? 'rotate-180' : ''}`} />
      </button>
      <div id={regionId} role="region" aria-labelledby={buttonId} data-open={shown ? 'true' : 'false'} className="disclose" {...(wanted ? {} : { inert: true })}>
        <div>
          {mounted ? <TraceBody fit={fit} /> : null}
        </div>
      </div>
    </div>
  );
}

function TraceBody({ fit }: { fit: Fit }) {
  const steps = fitSteps(fit);
  return (
    <div className="pt-2">
      <ol className="space-y-3">
        {steps.map((step) => {
          const ratio = step.max === 0 ? 0 : Math.min(1, step.score / step.max);
          const tone = fitTone(ratio * 100);
          return (
            <li key={step.key} data-fit-step={step.key}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="font-bold text-ink">{step.name}</span>
                <span className={`font-extrabold tabular-nums ${INK[tone]}`}>{step.score}/{step.max}</span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
                <div data-fit-bar={tone} className={`grow-x h-full w-full rounded-full ${BAR[tone]}`} style={{ transform: `scaleX(${ratio})` }} />
              </div>
              <p className="mt-1 text-xs text-ink-muted">{step.text}</p>
              {step.key === 'skills' && fit.matchedSkills.length + fit.missingSkills.length > 0 ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5" data-fit-skills>
                  {fit.matchedSkills.map((skill) => <span key={`m-${skill}`} data-skill="matched" className={`${chip} bg-mint-soft text-mint-ink`}><Check aria-hidden="true" className="h-3 w-3" strokeWidth={3} />{skill}</span>)}
                  {fit.missingSkills.map((skill) => <span key={`x-${skill}`} data-skill="missing" className={`${chip} bg-coral-soft/60 text-coral-ink`}>{skill}</span>)}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
      {fit.partial ? <p data-fit-partial className="mt-3 text-xs text-ink-muted">No description was available, so skills were not scored.</p> : null}
      <p className="mt-3 text-xs font-bold text-ink">Total <span className="tabular-nums">{fit.total}</span>/100</p>
    </div>
  );
}
