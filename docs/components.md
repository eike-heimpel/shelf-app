# Components

UI components in `src/lib/components/`. This doc provides a reference for what each component does.

## Component Reference

| Component | Purpose |
|-----------|---------|
| `ComparisonCard.svelte` | A/B comparison UI — two titles stacked with midline anchor for user choice |
| `DiscoveryCard.svelte` | Discovery UI — single title with seen/unseen buttons, midline anchor matches ComparisonCard |
| `FramingHintModal.svelte` | One-time modal explaining how to think about A/B choices per shelf |
| `GreatestUnlockCard.svelte` | Card announcing Greatest shelf is available (home page) |
| `GreatestUnlockModal.svelte` | Modal for user to accept or defer Greatest shelf |
| `HowItWorksSheet.svelte` | Bottom sheet explaining the app concept |
| `InterruptedSessionBanner.svelte` | Banner shown when user returns after abandoning a session |
| `LockedGreatestSheet.svelte` | Sheet explaining Greatest is locked until Favorites settles |
| `OnboardingView.svelte` | First-run view with "Get Started" and restore options |
| `PlacementMiniRun.svelte` | Overlay for placement mini-runs (3-5 comparisons to place one title) |
| `SeenStateWarningDialog.svelte` | Confirmation dialog when changing a title's seen state |
| `SessionChooserSheet.svelte` | Bottom sheet for selecting session type (standard, discovery-only, band-restricted) |
| `SessionRecap.svelte` | End-of-session summary before returning to home |
| `ShelfBlock.svelte` | Home page shelf display with preview and navigation |
| `ShelfEducationCard.svelte` | Educational card explaining shelf mechanics |
| `ShelfTabs.svelte` | Tab bar for switching between shelves |
| `ShelvesInfoSheet.svelte` | Sheet with detailed shelf explanations |
| `SnapshotBlock.svelte` | Post-session snapshot showing what changed (new titles, shifts) |
| `TitleActionsSheet.svelte` | Bottom sheet with actions for a title (remove from shelf, add note, placement) |
| `TitleSearchOverlay.svelte` | Search overlay for finding titles (local + Wikidata) |
| `TitleTile.svelte` | Reusable title display with rank and name |
| `Toast.svelte` | Unified toast notification — reads from `toastStore`, supports optional undo |

## Key Flows

### Session Flow
`OnboardingView` → `/session` route → `DiscoveryCard` / `ComparisonCard` → `SessionRecap` → `SnapshotBlock` on home

### Shelf Interaction
`ShelfBlock` (home) → `/shelf/[id]` route → `TitleTile` list → `TitleActionsSheet` → `PlacementMiniRun` (optional)

### Greatest Unlock
`GreatestUnlockModal` (triggered by Favorites settling) → user choice → `GreatestUnlockCard` (if accepted) or Settings toggle (if deferred)

## Related

- Session modes: `docs/engine.md` (Session Modes section)
- Framing hints: `docs/glossary.md` (Framing Hint entry)
- Placement mini-runs: `docs/glossary.md` (Placement Mini-Run entry)
