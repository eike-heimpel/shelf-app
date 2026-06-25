# Shelf Detail

The library view for browsing a single shelf's contents.

**Route**: `/shelf/[id]` — Implementation: `src/routes/shelf/[id]/+page.svelte`

## Entry Point

From Home, the shelf block header is fully tappable. Tapping navigates to `/shelf/{shelfId}`. The info (i) button opens the shelf info modal without navigating.

Home shows a preview of each shelf (max 6 items). When a shelf has more than 6 items, a "View all" row appears below the preview, linking to the detail page.

Implementation: `src/lib/components/ShelfBlock.svelte`, `src/routes/+page.svelte`

## View Modes

Two-state toggle controls what's displayed:

- **Highlights** (default) — Top 25 items from the shelf
- **Full shelf** — All items on the shelf

Toggle uses the `paper-pill-tab` styling system.

## Rank Column

Each row displays a faint rank number on the left:

- Shows the item's true position within that shelf's ordering
- Persists through filtering (search result for item #39 still shows "39")
- Per-shelf, not global (future shelves will have independent rankings)

## Search

Filters titles within the currently selected view:

- In Highlights: searches top 25 only
- In Full shelf: searches all items

Clearing search returns to the full view.

## Data Flow

```
shelvesStore[shelfId].orderedTitleIds
         ↓
   effectiveIds (or fallback to seen list)
         ↓
   viewMode filter (highlights: top 25)
         ↓
   search filter
         ↓
   filteredIds (rendered with true rank from effectiveIds)
```

## Title Interaction

Tapping a title opens `TitleActionsSheet`, which allows:

- **Remove from shelf** — Resets the title to unrated (as if never seen). Title is removed from all shelf orderings and may resurface in discovery later. Requires confirmation.
- **Refine placement** — Starts a placement mini-run to reorder the title on a shelf.
- **Add quick thought** — Optional short note about the title.

See `src/lib/components/TitleActionsSheet.svelte` and `src/lib/components/PlacementMiniRun.svelte`.
