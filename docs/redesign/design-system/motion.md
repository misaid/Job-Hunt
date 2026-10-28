# Motion

Motion explains where something went. It never decorates.

- **Layout moves** use a spring (stiffness about 420, damping about 34). A job card dragged to a new column lands with the same spring; the card it leaves behind closes the gap.
- **Drag.** While dragging: scale 1.04, `shadow-lift`, `dragSnapToOrigin` when dropped outside a column. The column under the pointer switches to `violet-soft` with a 1px violet border.
- **Tabs.** A single violet pill slides between tabs. Page content fades and slides 14px over 220 ms; no stagger between pages.
- **Lists.** Rows enter with a 14px slide and 40 ms stagger on first view only. A sent item exits to the right (60px) while its height collapses.
- **Numbers and bars.** Figures count up over 0.8 s, bars grow from zero over 0.7 s, rings fill over 1 s, once per page view.
- **Send.** The approved draft becomes a violet bubble that springs in from 20px below.
- **Confetti.** Only when a job reaches Offer. One burst, 90 particles, the five accent hues.
- **Reduced motion.** With `prefers-reduced-motion` set, drop every animation except opacity changes and skip confetti.
- No looping or ambient animation: no pulsing dots, floating shapes or rotating icons.
