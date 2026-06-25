import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

function isNative(): boolean {
	return (
		typeof window !== 'undefined' &&
		'Capacitor' in window &&
		(window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.() === true
	);
}

export function lightImpact(): void {
	if (!isNative()) return;
	Haptics.impact({ style: ImpactStyle.Light });
}

export function successNotification(): void {
	if (!isNative()) return;
	Haptics.notification({ type: NotificationType.Success });
}
