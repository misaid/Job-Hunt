/** A small turning ring for work that holds the browser. Constant motion, so linear; still under reduced motion. */
export function Spinner() {
  return <span aria-hidden="true" className="inline-block h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none" />;
}
