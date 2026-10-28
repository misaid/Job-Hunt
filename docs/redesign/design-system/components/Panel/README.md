A white (surface) rounded block that groups one idea, plus the KPI tile used in rows at the top of Insights and campaign pages.

**Provide:** a title, an optional hint in `ink-muted`, optional controls at the right of the header, and content.

- Panels sit on `canvas`, never inside another panel. Inside a panel, use `surface-2` for sunken areas.
- `radius-xl`, `shadow-card`, padding `space-4`. No border.
- A KPI tile is one figure in `figure` style, a label above it and one comparison line below. The comparison is `mint-ink` for good, `sun-ink` for caution, `ink-muted` otherwise. Include the sample size when it is small ("3 of 10 invited").
- Figures count up on first view over 0.8 s and never again.
