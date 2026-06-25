/**
 * Engine Configuration
 *
 * Central configuration for all engine parameters.
 * Spec reference: Engine Spec v1.1
 */

export interface GlickoConfig {
	initialRating: number;
	initialRD: number;
	rdMin: number;
	rdShrink: number;
	rdShrinkAlpha: number; // informativeness weight for RD shrinkage
	kBase: number;
	ratingScale: number; // D in Elo formula
}

export interface DiscoveryWeights {
	popularity: number;
	personalization: number;
}

export interface DiscoveryConfig {
	cooldownTitles: number;
	weights: DiscoveryWeights;
	smoothing: number;
	topN: number;
	epsilonEarly: number;
	epsilonNormal: number;
	personalizationScaleEarly: number;
	personalizationScaleNormal: number;
	personalizationMinEarly: number;
	personalizationMinNormal: number;
	personalizationMax: number;
	popularityFloorEarly: number;
	popularityFloorNormal: number;
}

export interface ABFocusConfig {
	rdWeight: number; // a: uncertainty priority
	recencyWeight: number; // b: boost for not-recently-compared
	cooldownWeight: number; // c: penalty for cooldown
	fatigueWeight: number; // d: penalty for frequent appearance
	// Top bias: focus comparisons on top of shelf once stabilized
	topBiasPlateauK: number; // ranks 1..K have equal priority (no bias)
	topBiasHalfLife: number; // exponential decay rate after plateau
	topBiasMaintenanceProb: number; // probability of unbiased pick (tail maintenance)
	topBiasRDThreshold: number; // only apply bias when avgRD below this
}

export interface WideningTier {
	windowMultiplier: number;
	ratingGapMax: number;
}

export interface AnchorTierConfig {
	ratingGapMax: number;
	anchorPositions: number[]; // percentile positions (0-1), e.g., [0.1, 0.5, 0.9]
}

export interface ABOpponentConfig {
	neighborWindow: number; // W: ranks to consider
	closenessWeight: number;
	uncertaintyWeight: number;
	fatigueWeight: number;
	repeatPenaltyWeight: number;
	pairCooldownMs: number;
	ratingGapMax: number;
	wideningTiers: WideningTier[];
	anchorTier: AnchorTierConfig;
}

export interface ABConfig {
	focus: ABFocusConfig;
	opponent: ABOpponentConfig;
	titleFatigueSize: number;
}

export interface SessionConfig {
	minSeenForAB: number;
	discoveryChunkSize: number;
	abChunkSize: number;
}

export interface GreatestBootstrapConfig {
	bootThreshold: number; // comparisons before boot phase ends
	earlyBandMax: number; // contender band during boot (Favorites ranks 1-N)
	postBootBandMax: number; // expanded band after boot
	challengerRate: number; // probability of challenger injection per comparison
	challengerWeightFloor: number; // minimum weight for distant challengers
}

export interface DiscoveryYieldConfig {
	alpha: number; // EMA smoothing factor for bad rate
	notificationThreshold: number; // Show exhaustion notification below this
	maxDiscoveryBlocks: number; // Maximum discovery blocks when yield is 1.0
	minDiscoveryBlocks: number; // Minimum discovery blocks (asymptotic floor)
}

export interface EngineConfig {
	glicko: GlickoConfig;
	discovery: DiscoveryConfig;
	ab: ABConfig;
	session: SessionConfig;
	greatestBootstrap: GreatestBootstrapConfig;
	discoveryYield: DiscoveryYieldConfig;
}

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
	glicko: {
		initialRating: 1500,
		initialRD: 350,
		rdMin: 80,
		rdShrink: 0.95,
		rdShrinkAlpha: 0.05,
		kBase: 32,
		ratingScale: 400,
	},
	discovery: {
		cooldownTitles: 30,
		weights: {
			popularity: 1.0,
			personalization: 0.5,
		},
		smoothing: 1,
		topN: 30,
		epsilonEarly: 0.0,
		epsilonNormal: 0.02,
		personalizationScaleEarly: 0.25,
		personalizationScaleNormal: 0.5,
		personalizationMinEarly: -0.10,
		personalizationMinNormal: -0.50,
		personalizationMax: 0.50,
		popularityFloorEarly: 0.35,
		popularityFloorNormal: 0.0,
	},
	ab: {
		focus: {
			rdWeight: 1.0,
			recencyWeight: 0.6,
			cooldownWeight: 0.8,
			fatigueWeight: 0.6,
			topBiasPlateauK: 25,
			topBiasHalfLife: 20,
			topBiasMaintenanceProb: 0.1,
			topBiasRDThreshold: 200,
		},
		opponent: {
			neighborWindow: 6,
			closenessWeight: 1.0,
			uncertaintyWeight: 0.7,
			fatigueWeight: 0.9,
			repeatPenaltyWeight: 3.0,
			pairCooldownMs: 60000, // 1 minute cooldown to prevent tight loops
			ratingGapMax: 400,
			wideningTiers: [
				{ windowMultiplier: 2, ratingGapMax: 500 },
				{ windowMultiplier: 3, ratingGapMax: 600 },
			],
			anchorTier: {
				ratingGapMax: 700,
				anchorPositions: [0.1, 0.5, 0.9], // near-top, mid-band, near-bottom
			},
		},
		titleFatigueSize: 4, // cooldownTitleAB from spec
	},
	session: {
		minSeenForAB: 12,
		discoveryChunkSize: 8,
		abChunkSize: 8,
	},
	greatestBootstrap: {
		bootThreshold: 30,
		earlyBandMax: 25,
		postBootBandMax: 50,
		challengerRate: 0.1,
		challengerWeightFloor: 0.1,
	},
	discoveryYield: {
		alpha: 0.15,
		notificationThreshold: 0.15,
		maxDiscoveryBlocks: 10,
		minDiscoveryBlocks: 1,
	},
};

export const config = DEFAULT_ENGINE_CONFIG;
