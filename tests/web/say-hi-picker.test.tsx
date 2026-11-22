// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SayHiPicker from '@/components/SayHiPicker';
import { MIN_SENDS_FOR_RATE, orderFirstMessageVariants } from '@/lib/outreach';
import type { VariantPayload } from '../../src/shared/api-contract';

afterEach(cleanup);

const stats = (sent: number, replyRate: number): VariantPayload['stats'] => ({ key: 'k', sent, accepted: sent, replied: Math.round((sent * replyRate) / 100), acceptRate: 100, replyRate, confidence: 'low', positive: 0, neutral: 0, negative: 0, positiveRate: 0 });
const variant = (code: string, name: string, over: Partial<VariantPayload> = {}): VariantPayload => ({ id: `var_${code.toLowerCase()}`, code, name, stage: 'first_message', template: `Hi [Name], ${name}`, stats: null, ...over });

const VARIANTS: VariantPayload[] = [
  variant('M1', 'Direct ask', { stats: stats(2, 100) }),
  variant('M2', 'Warm intro', { stats: stats(8, 25) }),
  variant('M3', 'Advice first', { stats: stats(10, 40) }),
  variant('N1', 'A note', { stage: 'connection_note' }),
  variant('F1', 'A follow up', { stage: 'follow_up' }),
];

function Harness({ variants = VARIANTS, onPick = () => undefined, onPersonalize = () => undefined, start = null }: { variants?: VariantPayload[]; onPick?: (id: string) => void; onPersonalize?: () => void; start?: string | null }) {
  const [selected, setSelected] = useState<string | null>(start);
  return <SayHiPicker variants={variants} selected={selected} busy={false} readonly={false} personalizing={false} onPick={(id) => { setSelected(id); onPick(id); }} onPersonalize={onPersonalize} />;
}

const options = () => screen.getAllByRole('radio').map((radio) => radio.textContent ?? '');

describe('SayHiPicker', () => {
  it('shows a stored variant name without dashes as punctuation, sentence-cased', () => {
    render(<Harness variants={[variant('M1', 'direct ask - short', { stats: null })]} />);
    expect(options()[0]).toContain('Direct ask, short');
    expect(screen.getByRole('radio').querySelector('b')?.textContent).toBe('M1Direct ask, short');
  });

  it('is a radiogroup whose options have role radio and aria-checked', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const group = screen.getByRole('radiogroup', { name: /first message/i });
    const radios = within(group).getAllByRole('radio');
    expect(radios.length).toBe(3);
    expect(radios.every((radio) => radio.getAttribute('aria-checked') === 'false')).toBe(true);
    await user.click(radios[1]!);
    expect(within(group).getAllByRole('radio').map((radio) => radio.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
  });

  it('arrow keys move the selection', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    // Ordered: M3 (40%), M2 (25%), then M1 (too few sends, by code).
    const [first] = screen.getAllByRole('radio');
    first!.focus();
    await user.keyboard('{ArrowDown}');
    expect(onPick).toHaveBeenLastCalledWith('var_m2');
    expect(document.activeElement).toBe(screen.getAllByRole('radio')[1]);
    await user.keyboard('{ArrowRight}');
    expect(onPick).toHaveBeenLastCalledWith('var_m1');
    await user.keyboard('{ArrowRight}');
    expect(onPick).toHaveBeenLastCalledWith('var_m3');
    await user.keyboard('{ArrowUp}');
    expect(onPick).toHaveBeenLastCalledWith('var_m1');
    await user.keyboard('{ArrowLeft}');
    expect(onPick).toHaveBeenLastCalledWith('var_m2');
  });

  it('lists only first_message variants', () => {
    render(<Harness />);
    const text = options().join(' | ');
    expect(text).toContain('M1');
    expect(text).toContain('M3');
    expect(text).not.toContain('N1');
    expect(text).not.toContain('F1');
  });

  it('orders by reply rate once a variant has 5 sends', () => {
    expect(MIN_SENDS_FOR_RATE).toBe(5);
    render(<Harness />);
    const codes = options().map((text) => /M\d/.exec(text)?.[0]);
    expect(codes).toEqual(['M3', 'M2', 'M1']);
    expect(options()[0]).toContain('40%');
    expect(orderFirstMessageVariants(VARIANTS).map((v) => v.code)).toEqual(['M3', 'M2', 'M1']);
  });

  it('shows no rate below that, and never repeats "not enough sends" on every card', () => {
    render(<Harness />);
    const radios = screen.getAllByRole('radio');
    expect(radios[2]!.textContent).not.toMatch(/reply|sent/);
    expect(radios[2]!.textContent).not.toContain('not enough sends');
    expect(radios[0]!.textContent).toContain('reply');
    // An 100% rate on two sends is never shown.
    expect(radios[2]!.textContent).not.toContain('100%');
  });

  it('Personalize shows only after a pick', async () => {
    const user = userEvent.setup();
    const onPersonalize = vi.fn();
    render(<Harness onPersonalize={onPersonalize} />);
    expect(screen.queryByRole('button', { name: /Personalize/ })).toBeNull();
    await user.click(screen.getAllByRole('radio')[0]!);
    await user.click(screen.getByRole('button', { name: /Personalize/ }));
    expect(onPersonalize).toHaveBeenCalledTimes(1);
  });

  it('scrolls inside a max height when there are more than 6', () => {
    const many = Array.from({ length: 7 }, (_, i) => variant(`M${i + 1}`, `V${i + 1}`));
    const { rerender } = render(<Harness variants={many} />);
    expect(screen.getByRole('radiogroup').className).toContain('overflow-y-auto');
    rerender(<Harness variants={many.slice(0, 6)} />);
    expect(screen.getByRole('radiogroup').className).not.toContain('overflow-y-auto');
  });
});
