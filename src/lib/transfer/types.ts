import type { ShelfId, TitleState } from '../types';

// Export format uses legacy fog states for backwards compatibility
export type ExportTitleState = 'seen' | 'unseen' | 'unsure' | 'unrated';

export interface ExportSchema {
	schemaVersion: 1;
	exportedAt: string;
	app: {
		name: 'Shelf';
		appVersion: string;
	};
	device: {
		localDeviceId: string;
	};
	catalog: {
		source: 'bundled' | 'tmdb' | 'mixed' | 'unknown';
	};
	titles: ExportTitle[];
	shelves: ExportShelf[];
	events: ExportEvent[];
}

export interface ExportTitle {
	titleKey: string;
	externalIds: {
		tmdb?: number;
		imdb?: string;
	};
	fallback: {
		name: string;
		year: number | null;
	};
	user: {
		seenState: ExportTitleState;
		firstSeenAt: string | null;
		lastFogTouchedAt: string | null;
		watchlist?: boolean;
		watchlistedAt?: string | null;
		note?: string | null;
		noteUpdatedAt?: string | null;
	};
}

export interface ExportShelf {
	shelfId: ShelfId;
	label: string;
	order: string[];
	stats: {
		comparisonsCount: number;
		lastUpdatedAt: string | null;
	};
	items: ExportShelfItem[];
}

export interface ExportShelfItem {
	titleKey: string;
	rating: number;
	rd: number;
	matchesPlayed: number;
	lastComparedAt: string | null;
	activatedAt: string | null;
}

export type ExportEvent = ExportFogEvent | ExportCompareEvent;

export interface ExportFogEvent {
	eventId: string;
	type: 'fog';
	ts: string;
	titleKey: string;
	result: 'seen' | 'unseen' | 'unsure';
}

export interface ExportCompareEvent {
	eventId: string;
	type: 'compare';
	ts: string;
	shelfId: ShelfId;
	left: string;
	right: string;
	winner: 'left' | 'right';
}

export interface ValidationResult {
	valid: boolean;
	errors: string[];
}

export interface InternalState {
	customTitles: Array<{ id: string; name: string; year: number | null; externalIds?: { tmdb?: number; imdb?: string } }>;
	userStates: Array<{ titleId: string; state: TitleState; lastTouchedAt?: number; addedByUser?: boolean; watchlist?: boolean; watchlistedAt?: number; note?: string | null; noteUpdatedAt?: number | null }>;
	shelves: Array<{ id: ShelfId; name: string; orderedTitleIds: string[]; updatedAt: number }>;
	ratings: Array<{
		shelfId: ShelfId;
		titleId: string;
		rating: number;
		rd: number;
		matchesPlayed: number;
		lastComparedAt: number | null;
	}>;
	history: Array<
		| { kind: 'discovery'; titleId: string; outcome: 'shelved' | 'rejected_seen' | 'watchlist' | 'rejected_unseen'; timestamp: number }
		| { kind: 'compare'; winnerId: string; loserId: string; shelfId: ShelfId; timestamp: number }
	>;
}
