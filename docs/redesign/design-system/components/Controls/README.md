Settings controls: a stepper for numbers, a switch for on and off, and search.

**Provide:** a label, a one-line hint with the current use ("today 3 used"), and the value.

- Stepper: round minus and plus buttons around the figure; minimum 0. The label states what 0 means when it is special ("0 = unlimited").
- Switch: `role="switch"` and `aria-checked`. Violet when on. A switch that reveals more fields expands them with a short height animation.
- Settings are grouped into panels: Daily and weekly caps, Timing, Session and data, Message variants.
- Save is one primary button per page; it confirms with a toast.
