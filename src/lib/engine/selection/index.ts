/**
 * Selection Modules
 *
 * Export selection algorithms for discovery and A/B prompt generation.
 */

export { selectDiscoveryTitle } from './discovery-selector';
export { selectFocusTitle } from './focus-selector';
export { selectOpponent } from './opponent-selector';
export { selectBandPair, countSeenInBand } from './band-selector';
export {
	isGreatestBootPhase,
	getContenderBandMax,
	selectGreatestBootFocus,
	selectChallenger,
	selectChallengerOpponent,
	shouldInjectChallenger,
	computeRankWeight,
	computeChallengerWeight
} from './greatest-bootstrap';
