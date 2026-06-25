# Import/Export (Transfer)

User data backup and restore via canonical JSON format.

## Module Location

All transfer logic in `src/lib/transfer/`:

| File | Purpose |
|------|---------|
| `types.ts` | Export schema types |
| `device.ts` | Device ID generation/persistence |
| `export.ts` | `createExport()` — builds canonical JSON from stores |
| `validate.ts` | `validateExportSchema()` — structure + referential integrity |
| `migrate.ts` | `migrate()` — schema version upgrades |
| `import.ts` | `transformToInternalState()` + `applyImport()` |
| `index.ts` | Public API re-exports |

## Export Schema

Schema version 1. Includes:
- App metadata, device ID, catalog source
- `titles[]` — all referenced titles with fallback name/year, user state, and notes
- `shelves[]` — shelf metadata, order, and per-item Glicko ratings
- `events[]` — append-only history (discovery + compare events)

Types defined in `src/lib/transfer/types.ts`.

## Export Flow

1. `createExport()` reads all stores via Svelte's `get()`
2. Collects titles referenced by user state, shelves, or history
3. Transforms internal types to export schema
4. Generates `eventId` for each history entry via `crypto.randomUUID()`

## Import Flow

1. User selects JSON file in Settings
2. `validateExportSchema()` checks structure and referential integrity
3. `migrate()` upgrades older schema versions (shows warning if migrated)
4. Confirmation modal warns about data replacement
5. On confirm:
   - `transformToInternalState()` converts export → internal types
   - `applyImport()` calls `storage.fullReset()` then writes all stores
   - Page reload to reset Svelte store state

## Schema Migration

`migrate()` in `src/lib/transfer/migrate.ts` handles version upgrades:

- **Current version:** passes through unchanged
- **Older versions:** applies sequential migrations (v1→v2→v3...)
- **Future versions:** rejects with "please update the app" message

Migration functions are registered in the `migrations` record by source version. Each migration transforms the data shape for the next version.

`CURRENT_SCHEMA_VERSION` constant tracks the latest schema version.

## Validation

Rejects if:
- `schemaVersion` invalid type or > current (future version)
- Required keys missing (`titles`, `shelves`, `events`)
- Any `titleKey` ref in shelves/events not found in `titles`

Unknown extra fields are ignored (forward compatible).

## UI

Settings page at `src/routes/settings/+page.svelte`:
- Export button downloads `shelf-backup-YYYYMMDD-HHMM.json`
- Import button opens file picker with validation and confirmation modal

## Related

- Storage adapter: `docs/stores.md`
- Domain types: `docs/domain-model.md`
