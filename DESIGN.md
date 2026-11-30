# Market Research Workspace design direction

## Reference and intent

- Reference: https://pixel-path-workflow.lovable.app/
- Captured: 2026-11-29, desktop 1440 × 1000, full-page screenshot plus rendered content and branding extraction.
- Intent: borrow the reference's restrained enterprise visual language and persistent orientation patterns. Do not copy its demo workflow. The operating model is **Scope → Plan → Collect → Process → Analyse → Review → Deliver → Monitor**.

## Visual system

The extracted reference uses DM Sans, a pale blue-grey canvas, a dark navy fixed sidebar, compact white cards and blue actions. Extracted core roles:

| Role | Value |
|---|---|
| Primary action | `#1645A2` |
| Sidebar / deep accent | `#04235C` |
| Canvas | `#F5F8FC` |
| Primary text | `#172B4B` |
| Border | approximately `#DEE3EA` |
| Base spacing | 4 px |
| Typical radius | 5–6 px |

Typography observed in the capture: DM Sans throughout, approximately 29 px for page titles, 23 px for major section titles and 12 px for body copy. The workspace uses the same proportions with system fallback fonts when DM Sans is unavailable.

## Product hierarchy

1. Fixed sidebar: workflow destinations, ordered by how work is performed.
2. Project bar: active project, pending human decisions and analyst identity.
3. Lifecycle rail: status and position across all eight phases.
4. Step guide: purpose, required input, completion condition and next destination.
5. Workspace content: data and actions for only the current phase.
6. Previous/next workflow navigation.

Surveys are an optional collection method. They do not gate desk research. Processing is the deterministic and agent pipeline that cleans, structures and validates collected evidence. Publication remains blocked by unresolved material review items.

## Component rules

- Cards use white backgrounds, one-pixel cool-grey borders and minimal shadow.
- Blue is reserved for primary actions, active navigation and current workflow position.
- Green means completed or approved; amber means human attention; red means rejected or failed.
- Tables remain dense but must always include context above them.
- Agent activity exposes operational events, evidence references, model/fallback identity and outputs. It never presents hidden chain-of-thought.
- While a worker is active, show a compact animated research-bot presence beside a plain-language current task. Motion may signal activity through floating, blinking, scanning and pulsing states, and must respect `prefers-reduced-motion`.
- Every phase must state: why it exists, what it consumes, what it produces and what comes next.

## Implementation consistency

All application surfaces resolve through `app/design-system.css`, imported last. This compatibility layer maps the original dashboard, pipeline and printable-report classes onto the same semantic tokens used by the newer research workspaces. Page-specific styles may define layout, but must not introduce a competing brand palette, shell width, button treatment, card radius or typography scale.

The interactive workspace uses a 248 px desktop sidebar, 72 px project bar, 1240 px content container, 6 px surface radius and one-pixel `#D9E1EC` borders. The standalone report intentionally omits workspace navigation for printing, while retaining the same canvas, navy header, blue actions, typography and surface treatment.

## Responsive behavior

At tablet widths the sidebar collapses to icons and the lifecycle becomes horizontally scrollable. At phone widths the sidebar is hidden, cards become single-column where necessary, and the step guide stacks its input/completion/next fields.

## Known approximations

Spacing and shadows are visual estimates from the inspected desktop capture. The reference did not establish mobile interaction or hover behavior, so those are workspace-specific implementation choices.
