import type { ExportSchema } from './types';

export const CURRENT_SCHEMA_VERSION = 1;

type MigrationFn = (data: Record<string, unknown>) => Record<string, unknown>;

const migrations: Record<number, MigrationFn> = {
	// Example for future migrations:
	// 1: migrateV1toV2,
};

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface MigrationResult {
	data: ExportSchema;
	migrated: boolean;
	fromVersion: number;
}

export function migrate(data: unknown): MigrationResult {
	if (!isObject(data)) {
		throw new Error('Invalid export data: root must be an object');
	}

	const version = typeof data.schemaVersion === 'number' ? data.schemaVersion : 1;

	if (version > CURRENT_SCHEMA_VERSION) {
		throw new Error(
			`Export was created with a newer app version (schema v${version}). ` +
			`This app supports up to v${CURRENT_SCHEMA_VERSION}. Please update the app.`
		);
	}

	if (version === CURRENT_SCHEMA_VERSION) {
		return {
			data: data as unknown as ExportSchema,
			migrated: false,
			fromVersion: version
		};
	}

	let current: Record<string, unknown> = data;
	for (let v = version; v < CURRENT_SCHEMA_VERSION; v++) {
		const migrateFn = migrations[v];
		if (migrateFn) {
			current = migrateFn(current);
		}
	}

	return {
		data: current as unknown as ExportSchema,
		migrated: true,
		fromVersion: version
	};
}
