Chart rules for Insights. All charts are drawn to one scale, take colour from the tokens and print values.

**Provide:** the series, the unit, and a sample size where a rate is shown.

- Series colours, in order of use: `violet`, `coral`, `sun`, `mint`, `sky`. Two series maximum per chart where the reader must tell them apart; label them in a legend.
- Rates always show their sample size; under 5 sends the flag reads "low", under 20 "medium", else "good".
- Gridlines in `line`, axis text in `ink-muted` at 10 to 11px. Hover shows a dark tooltip with every series at that point.
- Bars animate from zero on first view; lines draw their path over 1 s. No motion on re-render.
- Heatmap cells vary only in opacity of `violet`; the value is printed in the cell when there is room.
