function isNative(): boolean {
	return (
		typeof window !== 'undefined' &&
		'Capacitor' in window &&
		(window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.() === true
	);
}

export async function shareFile(filename: string, content: string): Promise<boolean> {
	if (!isNative()) return false;

	const blob = new Blob([content], { type: 'application/json' });
	const file = new File([blob], filename, { type: 'application/json' });

	const filesArray = [file];
	if (!navigator.canShare?.({ files: filesArray })) {
		return false;
	}

	await navigator.share({ files: filesArray });
	return true;
}

export function canNativeShare(): boolean {
	return isNative();
}
