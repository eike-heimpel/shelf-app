export type Title = {
	id: string;
	name: string;
	year: number | null;
	// Rich metadata (present on catalog titles, optional on custom)
	genres?: string[];
	countries?: string[];
	decade?: string;
	moods?: string[];
	externalIds?: {
		tmdb?: number;
		imdb?: string;
	};
};

export type TitleState = 'shelved' | 'rejected_seen' | 'rejected_unseen' | 'watchlist' | 'unrated';

export type UserTitleState = {
    titleId: string;
    state: TitleState;
    lastTouchedAt?: number;
    addedByUser?: boolean;
    watchlist?: boolean;
    watchlistedAt?: number;
    note?: string | null;
    noteUpdatedAt?: number | null;
};

export type ShelfId = 'favorites' | 'greatest' | string;

export type ShelfState = 'forming' | 'settling' | 'settled';

export type Shelf = {
    id: ShelfId;
    name: string;
    orderedTitleIds: string[];
    updatedAt: number;
};

export type SessionKind = 'discovery' | 'refine' | 'blended' | 'placement';

export type Prompt =
    | { kind: 'discovery'; titleId: string }
    | { kind: 'compare'; leftId: string; rightId: string; shelfId: ShelfId };

export type DiscoveryOutcome = 'shelved' | 'rejected_seen' | 'watchlist' | 'rejected_unseen';

export type Result =
    | { kind: 'discovery'; titleId: string; outcome: DiscoveryOutcome }
    | { kind: 'compare'; winnerId: string; loserId: string; shelfId: ShelfId };

export type HistoryEntry =
    | { kind: 'discovery'; titleId: string; outcome: DiscoveryOutcome; timestamp: number }
    | { kind: 'compare'; winnerId: string; loserId: string; shelfId: ShelfId; timestamp: number };

export type Session = {
    id: string;
    kind: SessionKind;
    shelfId: ShelfId;
    prompts: Prompt[];
    results: Result[];
    startedAt: number;
    endedAt?: number;
};

export type Snapshot = {
    sessionId: string;
    shelfId: ShelfId;
    createdAt: number;
    newTitleIds: string[];
    moved: { titleId: string; from: number; to: number }[];
    discoveryCount: number;
    comparisonsCount: number;
    watchlistCount?: number;
    top1Before?: string;
    top1After?: string;
    enteredTop10?: string[];
    showCatalogExhaustedMessage?: boolean;
};

// Glicko-lite rating state per shelf-title
export type ShelfTitleStats = {
    shelfId: ShelfId;
    titleId: string;
    rating: number;
    rd: number; // rating deviation (uncertainty)
    matchesPlayed: number;
    lastComparedAt: number | null;
};

// Pair memory key: shelfId:minTitleId:maxTitleId
export type PairKey = `${ShelfId}:${string}:${string}`;

// Memory state for cooldowns and fatigue
export type EngineMemory = {
    pairLastSeenAt: Record<PairKey, number>;
    recentTitlesQueue: Record<ShelfId, string[]>;
    discoveryCooldownQueue: string[];
    smoothedBadRate: number;
};

// User profile for personalized discovery selection
export type UserProfile = {
    seenCounts: Record<string, number>;
    unseenCounts: Record<string, number>;
    shelfAddCounts: Record<string, number>;
    shelfRejectCounts: Record<string, number>;
};

/**
 * Profile delta: incremental updates to apply to a profile.
 * Separating this from full UserProfile makes the update algorithm explicit and iterable.
 */
export type ProfileDelta = {
    /** Feature keys to increment in shelfAddCounts (e.g., ["genre:Horror", "decade:1980s"]) */
    shelfAdds?: string[];
    /** Feature keys to increment in shelfRejectCounts */
    shelfRejects?: string[];
    /** Weight multiplier for this delta (default 1.0). Use <1 for weaker signals. */
    weight?: number;
};

// Session start options for different session modes
export type SessionStartOptions = {
    discoveryOnly?: boolean;
    bandRestricted?: {
        bandStart: number;  // 0-indexed position (inclusive)
        bandEnd: number;    // 0-indexed position (exclusive)
    };
};

