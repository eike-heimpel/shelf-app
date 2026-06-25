import type { ValidationResult, ExportSchema } from './types';
import { CURRENT_SCHEMA_VERSION } from './migrate';

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateExportSchema(data: unknown): ValidationResult {
	const errors: string[] = [];

	if (!isObject(data)) {
		return { valid: false, errors: ['Root must be an object'] };
	}

	// Schema version - accept current or older versions that can be migrated
	const version = data.schemaVersion;
	if (typeof version !== 'number' || version < 1) {
		return { valid: false, errors: [`Invalid schema version: ${version ?? 'missing'}`] };
	}
	if (version > CURRENT_SCHEMA_VERSION) {
		return {
			valid: false,
			errors: [
				`Export from newer app version (schema v${version}). ` +
				`This app supports up to v${CURRENT_SCHEMA_VERSION}. Please update the app.`
			]
		};
	}

	// Required sections - accept both current and legacy app names
	if (!isObject(data.app) || (data.app.name !== 'Shelf' && data.app.name !== 'MyTop10')) {
		errors.push('Invalid or missing app metadata');
	}

	// Titles array
	if (!Array.isArray(data.titles)) {
		errors.push('titles must be an array');
	} else {
		for (const [i, title] of data.titles.entries()) {
			if (!isObject(title)) {
				errors.push(`titles[${i}] must be an object`);
				continue;
			}
			if (typeof title.titleKey !== 'string' || !title.titleKey) {
				errors.push(`titles[${i}] missing titleKey`);
			}
			if (!isObject(title.fallback) || typeof title.fallback.name !== 'string') {
				errors.push(`titles[${i}] missing fallback.name`);
			}
			// Validate note field if present
			if (isObject(title.user)) {
				const note = title.user.note;
				if (note !== undefined && note !== null && typeof note !== 'string') {
					errors.push(`titles[${i}].user.note must be a string or null`);
				}
			}
		}
	}

	// Shelves array
	if (!Array.isArray(data.shelves)) {
		errors.push('shelves must be an array');
	} else {
		for (const [i, shelf] of data.shelves.entries()) {
			if (!isObject(shelf)) {
				errors.push(`shelves[${i}] must be an object`);
				continue;
			}
			if (typeof shelf.shelfId !== 'string' || !shelf.shelfId) {
				errors.push(`shelves[${i}] missing shelfId`);
			}
			if (typeof shelf.label !== 'string') {
				errors.push(`shelves[${i}] missing label`);
			}
			if (!Array.isArray(shelf.order)) {
				errors.push(`shelves[${i}] missing order array`);
			}
		}
	}

	// Events array
	if (!Array.isArray(data.events)) {
		errors.push('events must be an array');
	} else {
		for (const [i, event] of data.events.entries()) {
			if (!isObject(event)) {
				errors.push(`events[${i}] must be an object`);
				continue;
			}
			if (event.type !== 'fog' && event.type !== 'compare') {
				errors.push(`events[${i}] has invalid type: ${event.type}`);
			}
		}
	}

	// Early return if basic structure is invalid
	if (errors.length > 0) {
		return { valid: false, errors };
	}

	// Referential integrity checks
	const titleKeys = new Set((data.titles as Array<{ titleKey: string }>).map((t) => t.titleKey));

	// Check shelf item references
	for (const [i, shelf] of (data.shelves as Array<{ items?: unknown[]; order?: string[] }>).entries()) {
		if (Array.isArray(shelf.items)) {
			for (const [j, item] of shelf.items.entries()) {
				if (isObject(item) && typeof item.titleKey === 'string' && !titleKeys.has(item.titleKey)) {
					errors.push(`shelves[${i}].items[${j}].titleKey "${item.titleKey}" not in titles`);
				}
			}
		}
		if (Array.isArray(shelf.order)) {
			for (const [j, key] of shelf.order.entries()) {
				if (!titleKeys.has(key)) {
					errors.push(`shelves[${i}].order[${j}] "${key}" not in titles`);
				}
			}
		}
	}

	// Check event references
	for (const [i, event] of (data.events as Array<{ type: string; titleKey?: string; left?: string; right?: string }>).entries()) {
		if (event.type === 'fog' && typeof event.titleKey === 'string' && !titleKeys.has(event.titleKey)) {
			errors.push(`events[${i}].titleKey "${event.titleKey}" not in titles`);
		}
		if (event.type === 'compare') {
			if (typeof event.left === 'string' && !titleKeys.has(event.left)) {
				errors.push(`events[${i}].left "${event.left}" not in titles`);
			}
			if (typeof event.right === 'string' && !titleKeys.has(event.right)) {
				errors.push(`events[${i}].right "${event.right}" not in titles`);
			}
		}
	}

	return { valid: errors.length === 0, errors };
}

export function assertValidExport(data: unknown): asserts data is ExportSchema {
	const result = validateExportSchema(data);
	if (!result.valid) {
		throw new Error(`Invalid export data: ${result.errors.join(', ')}`);
	}
}
