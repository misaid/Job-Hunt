// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Field } from '@/components/Field';

describe('Field', () => {
  it('gives inputs a 44px hit area on touch devices', () => {
    const html = renderToStaticMarkup(
      <Field label="Timezone"><input type="text" /></Field>,
    );
    expect(html).toMatch(/type="text"[^>]*pointer-coarse:h-11/);
  });
});
