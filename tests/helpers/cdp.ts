import type { CdpChannel, CdpEvent, CdpRequest, CdpResponse } from '../../src/browser/extension/transport.js';

/** Parses the JSON argument of the `__jobhuntQuery.<method>(...)` call inside an expression sent over CDP. */
export function argumentAt(expression: string, method: string): unknown {
  const marker = `__jobhuntQuery.${method}(`;
  const at = expression.indexOf(marker);
  if (at < 0) throw new Error(`no ${method} call in ${expression}`);
  const start = at + marker.length;
  let quote: string | null = null;
  let depth = 0;
  for (let i = start; i < expression.length; i += 1) {
    const char = expression[i] as string;
    if (quote !== null) {
      if (char === '\\') i += 1;
      else if (char === quote) {
        quote = null;
        if (depth === 0 && (expression[i + 1] === ',' || expression[i + 1] === ')')) {
          return JSON.parse(expression.slice(start, i + 1)) as unknown;
        }
      }
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '{' || char === '[' || char === '(') depth += 1;
    else if (char === '}' || char === ']' || char === ')') {
      if (depth === 0) return JSON.parse(expression.slice(start, i)) as unknown;
      depth -= 1;
      if (depth === 0) return JSON.parse(expression.slice(start, i + 1)) as unknown;
    }
  }
  throw new Error(`unterminated ${method} call`);
}

/** An in-memory CdpChannel that holds the transport's response and event subscriptions; a subclass supplies `send`. */
export abstract class FakeCdpChannel implements CdpChannel {
  protected handler: ((msg: CdpResponse) => void) | null = null;
  protected eventHandler: ((msg: CdpEvent) => void) | null = null;

  abstract send(msg: CdpRequest): void;

  onResponse(cb: (msg: CdpResponse) => void): () => void {
    this.handler = cb;
    return () => { this.handler = null; };
  }

  onEvent(cb: (msg: CdpEvent) => void): () => void {
    this.eventHandler = cb;
    return () => { this.eventHandler = null; };
  }
}
