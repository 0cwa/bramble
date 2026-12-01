import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useLayoutEffect,
	useState,
} from "react";
import { useCan, usePlatform } from "../../context/PlatformContext";
import {
	applyTextScale,
	browserTextScale,
	cacheSystemScale,
	clampScale,
	isTextLarge,
	readSystemScale,
	readTextSize,
	stepTextSize,
	TEXT_SIZE_KEY,
	type TextSize,
	writeTextSize,
} from "../text-size";

interface TextSizeContextValue {
	textSize: TextSize;
	setTextSize: (size: TextSize) => void;
	/** What "System" means right now, for the Settings row ("System (135%)"). */
	systemScale: number;
	/** The scale in effect, from the setting or the system. */
	scale: number;
}

const TextSizeContext = createContext<TextSizeContextValue | null>(null);

/** Applies the Text size setting to every screen under it. Mount above anything that paints. */
export function TextSizeProvider({ children }: { children: ReactNode }) {
	const { shell } = usePlatform();
	const keys = useCan("textSizeKeys");
	const [textSize, setTextSizeState] = useState<TextSize>(readTextSize);
	const [systemScale, setSystemScale] = useState(readSystemScale);
	const scale = textSize === "system" ? systemScale : textSize;

	// Before paint, so the first frame is already the right size.
	useLayoutEffect(() => applyTextScale(scale), [scale]);

	useEffect(() => {
		if (shell.onDisplaySettings) {
			return shell.onDisplaySettings(({ textScale }) => {
				const next = clampScale(textScale);
				cacheSystemScale(next);
				setSystemScale(next);
			});
		}
		// No OS signal: the browser's font size is the system's. Read fresh, since it may have
		// changed since the last cached value (the popup reopens on every use).
		const next = browserTextScale();
		cacheSystemScale(next);
		setSystemScale(next);
	}, [shell]);

	// Another window of the app changed it: the extension's pop-out, or the desktop's Quick Access.
	useEffect(() => {
		const onStorage = (e: StorageEvent) => {
			if (e.key === TEXT_SIZE_KEY || e.key === null) setTextSizeState(readTextSize());
		};
		window.addEventListener("storage", onStorage);
		return () => window.removeEventListener("storage", onStorage);
	}, []);

	const setTextSize = (size: TextSize) => {
		setTextSizeState(size);
		writeTextSize(size);
	};

	useEffect(() => {
		if (!keys) return;
		const onKey = (e: KeyboardEvent) => {
			if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
			// "=" is plus without Shift on most layouts, as in every browser.
			const direction =
				e.key === "+" || e.key === "=" ? 1 : e.key === "-" ? -1 : e.key === "0" ? 0 : null;
			if (direction === null) return;
			e.preventDefault();
			const next = stepTextSize(scale, direction);
			setTextSizeState(next);
			writeTextSize(next);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [keys, scale]);

	return (
		<TextSizeContext.Provider value={{ textSize, setTextSize, systemScale, scale }}>
			{children}
		</TextSizeContext.Provider>
	);
}

export function useTextSize(): TextSizeContextValue {
	const ctx = useContext(TextSizeContext);
	if (!ctx) throw new Error("useTextSize called outside TextSizeProvider");
	return ctx;
}

/** The text scale in effect, 1 outside a provider (a component rendered on its own in a test). */
export function useTextScale(): number {
	return useContext(TextSizeContext)?.scale ?? 1;
}

/** Above the default size: names and values wrap instead of being cut off. Matches the
 * `text-large:` variant, for what CSS can't decide alone. */
export function useTextLarge(): boolean {
	return isTextLarge(useTextScale());
}
