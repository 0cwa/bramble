import type { SyncedSettings } from "./entries-payload";

/** The synced setting holding the name given to one device, by its roster id. */
export const deviceNameKey = (deviceId: string): string => `device.name:${deviceId}`;

/** The name a device was given, or "" for none. Checked as read: another build or device wrote it. */
export function givenDeviceName(settings: SyncedSettings | undefined, deviceId: string): string {
	const value = settings?.[deviceNameKey(deviceId)]?.value;
	return typeof value === "string" ? value.trim() : "";
}
