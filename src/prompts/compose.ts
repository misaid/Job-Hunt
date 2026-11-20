/**
 * The pieces of a prompt the owner's wording goes into. The builders put these after their locked rules, so an
 * edit can never come before, inside or in place of a fence, a limit or the reply format.
 */

/** The shared writing style, as a titled block. Nothing at all when the style is blank. */
export function styleSection(style: string): string[] {
  const text = style.trim();
  return text === '' ? [] : ['', 'Style:', text];
}

/** A prompt's own wording and then the shared style, each as a titled block. */
export function wordingSections(guidance: string, style: string): string[] {
  const text = guidance.trim();
  return [...(text === '' ? [] : ['', 'Guidance:', text]), ...styleSection(style)];
}
