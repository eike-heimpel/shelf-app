import { config } from './config';

/**
 * Compute discovery yield: a continuous 0-1 metric measuring catalog discovery potential.
 *
 * discoveryYield = (1 - smoothedBadRate) * sqrt(unratedRatio)
 *
 * - High yield (near 1.0): lots of unrated catalog, discovery is productive
 * - Low yield (near 0.0): catalog exhausted or discovery unproductive
 * - Never exactly zero: asymptotic floor
 */
export function computeDiscoveryYield(
	unratedCount: number,
	catalogSize: number,
	smoothedBadRate: number
): number {
	if (catalogSize === 0) return 0;
	const unratedRatio = unratedCount / catalogSize;
	return (1 - smoothedBadRate) * Math.sqrt(unratedRatio);
}

/**
 * Update smoothed bad rate using exponential moving average.
 *
 * @param previous - Previous smoothed bad rate (0-1)
 * @param wasProductive - True if discovery result was 'shelved', false otherwise
 * @returns New smoothed bad rate
 */
export function updateSmoothedBadRate(previous: number, wasProductive: boolean): number {
	const alpha = config.discoveryYield.alpha;
	const current = wasProductive ? 0 : 1;
	return alpha * current + (1 - alpha) * previous;
}
