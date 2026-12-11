# Cell Movement and Mitosis Dashboard

**Joseph Pugmire · CPSC 4030 · Fall 2026**

An interactive D3.js dashboard for exploring how often cells divide, how far they move, and when divisions happen across lineages. It uses the ground-truth annotations for 25 time-lapse sequences across four cell lines (HEK293T, MCF10A, MDA-MB-231, U87).

## Links

- **Live dashboard:** https://jpugmire.github.io/cell-movement-dashboard/
- **Screencast:** https://youtu.be/GnFfq1B3sbc (also embedded on the dashboard page)
- **Process book:** [process-book.pdf](process-book.pdf)
- **AI prompt history:** [ai-history/](ai-history/)

## Views

1. **How often cells divide:** divisions per 100 cell-hours for each sequence, grouped by cell line. Click a bar to isolate a sequence, or use the checkboxes to combine sequences.
2. **How far each tracked cell moves:** cumulative distance for every track, with the median and middle-50% band. Camera shifts are corrected by default, and a toggle shows the raw distances.
3. **When divisions happen:** one row for each lineage with a division, and one tick for each division over the video's timeline. Drag across the timeline to select a time range.

The views are linked: clicking a division or a track highlights the matching cell and lineage in the other views.

## Deliverables

| Deliverable | Location |
|---|---|
| Final website and code | This repository / GitHub Pages |
| Process book | `process-book.pdf` |
| Screencast | Embedded on the dashboard page |
| AI prompt history | `ai-history/` |
| Peer assessment | Not applicable: individual project |
