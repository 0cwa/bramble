import { brambleGlyphDataUrl } from "./bramble-glyph-data";
import { themeTokens } from "./theme-tokens";

// Colours reference the --tp-* tokens (./theme-tokens.ts), never literals: the card is drawn in the
// colours Bramble draws with, as the menu is.
export const cornerStyles = `
			:host {
				display: block;
				color-scheme: light dark;
			}
${themeTokens(".tp-card")}
			.tp-card {
				background: var(--tp-surface);
				border: 1px solid var(--tp-border);
				border-radius: 14px;
				box-shadow:
					0 16px 48px rgba(0, 0, 0, 0.4),
					0 0 0 1px rgba(0, 0, 0, 0.15);
				font-family: system-ui, sans-serif;
				font-size: calc(13px * var(--tp-text-scale, 1));
				/* A long unbroken username wraps rather than running off the card. */
				overflow-wrap: anywhere;
				color: var(--tp-foreground);
				text-align: left;
				letter-spacing: normal;
				text-transform: none;
				font-style: normal;
				text-indent: 0;
				margin: 0;
				padding: 20px;
				box-sizing: border-box;
				/* Wider for larger text (--tp-text-scale, content/text-scale.ts), short of the window. */
				width: calc(360px * min(var(--tp-text-scale, 1), 1.6));
				max-width: calc(100vw - 24px);
			}
			/* Generic families only, buttons included: a page's own @font-face can claim any font name. */
			button {
				font-family: inherit;
			}
			.tp-head {
				display: flex;
				align-items: flex-start;
				justify-content: space-between;
				gap: 12px;
				margin-bottom: 18px;
			}
			.tp-head-main {
				display: flex;
				align-items: center;
				gap: 12px;
				min-width: 0;
			}
			.tp-icon {
				flex-shrink: 0;
				width: 38px;
				height: 38px;
				border-radius: 11px;
				background: color-mix(in oklab, var(--tp-foreground) 8%, transparent);
				border: 1px solid var(--tp-border);
				display: flex;
				align-items: center;
				justify-content: center;
				color: var(--tp-foreground);
			}
			.tp-glyph {
				width: 22px;
				height: 22px;
				background: currentColor;
				-webkit-mask: url(${brambleGlyphDataUrl}) center / contain no-repeat;
				mask: url(${brambleGlyphDataUrl}) center / contain no-repeat;
			}
			/* Vault text is generated content, which the page's find and selection don't reach. */
			[data-tp-text]::before {
				content: attr(data-tp-text);
			}
			.tp-choices {
				display: flex;
				flex-direction: column;
				gap: 8px;
				margin-bottom: 4px;
			}
			.tp-choice {
				display: flex;
				align-items: center;
				gap: 12px;
				width: 100%;
				padding: 10px 12px;
				background: color-mix(in oklab, var(--tp-foreground) 4%, transparent);
				border: 1px solid var(--tp-border);
				border-radius: 10px;
				color: inherit;
				font: inherit;
				text-align: left;
				cursor: pointer;
				transition:
					background 0.1s ease,
					border-color 0.1s ease,
					transform 0.05s ease;
			}
			.tp-choice:hover {
				background: color-mix(in oklab, var(--tp-foreground) 8%, transparent);
				border-color: color-mix(in oklab, var(--tp-foreground) 20%, transparent);
			}
			.tp-choice:active {
				transform: scale(0.99);
			}
			.tp-chevron {
				width: 18px;
				height: 18px;
				margin-left: auto;
				flex-shrink: 0;
				color: var(--tp-muted);
			}
			.tp-choice:hover .tp-chevron {
				color: var(--tp-foreground);
			}
			.tp-avatar {
				flex-shrink: 0;
				width: 34px;
				height: 34px;
				border-radius: 50%;
				background: color-mix(in oklab, var(--tp-foreground) 10%, transparent);
				border: 1px solid var(--tp-border);
				display: flex;
				align-items: center;
				justify-content: center;
				font-size: calc(12px * var(--tp-text-scale, 1));
				font-weight: 600;
				letter-spacing: 0.3px;
				color: var(--tp-foreground);
			}
			.tp-choice-text {
				display: flex;
				flex-direction: column;
				min-width: 0;
			}
			.tp-choice-primary {
				font-size: calc(13px * var(--tp-text-scale, 1));
				font-weight: 500;
				white-space: nowrap;
				overflow: hidden;
				text-overflow: ellipsis;
			}
			.tp-choice-sub {
				font-size: calc(12px * var(--tp-text-scale, 1));
				color: var(--tp-muted);
				margin-top: 1px;
				white-space: nowrap;
				overflow: hidden;
				text-overflow: ellipsis;
			}
			.tp-title {
				font-weight: 600;
				font-size: calc(16px * var(--tp-text-scale, 1));
				line-height: 1.3;
			}
			.tp-host {
				color: var(--tp-muted);
				font-size: calc(12px * var(--tp-text-scale, 1));
				margin-top: 4px;
			}
			.tp-note {
				color: var(--tp-muted);
				font-size: calc(13px * var(--tp-text-scale, 1));
				line-height: 1.45;
				margin: 2px 0 6px;
			}
			.tp-close {
				background: transparent;
				border: 0;
				color: var(--tp-muted);
				cursor: pointer;
				font-size: calc(18px * var(--tp-text-scale, 1));
				line-height: 1;
				padding: 2px 6px;
				border-radius: 6px;
			}
			.tp-close:hover {
				background: color-mix(in oklab, var(--tp-foreground) 6%, transparent);
				color: var(--tp-foreground);
			}
			.tp-row {
				display: flex;
				flex-direction: column;
				gap: 7px;
				margin-bottom: 14px;
			}
			.tp-label {
				font-size: calc(11px * var(--tp-text-scale, 1));
				color: var(--tp-muted);
				text-transform: uppercase;
				letter-spacing: 0.5px;
				font-weight: 500;
			}
			input.tp-input {
				background: color-mix(in oklab, var(--tp-foreground) 6%, transparent);
				border: 1px solid var(--tp-border);
				border-radius: 8px;
				color: var(--tp-foreground);
				padding: 10px 12px;
				font: inherit;
				font-size: calc(13px * var(--tp-text-scale, 1));
				outline: none;
				width: 100%;
				box-sizing: border-box;
			}
			input.tp-input:focus {
				border-color: color-mix(in oklab, var(--tp-foreground) 70%, transparent);
			}
			iframe.tp-field {
				display: block;
				width: 100%;
				border: 0;
				margin: 0;
				padding: 0;
				background: transparent;
				color-scheme: light dark;
			}
			iframe.tp-field[hidden] {
				display: none;
			}
			.tp-password-wrap {
				position: relative;
			}
			.tp-password-toggle {
				position: absolute;
				right: 6px;
				top: 50%;
				transform: translateY(-50%);
				background: transparent;
				border: 0;
				color: var(--tp-muted);
				cursor: pointer;
				font-size: calc(11px * var(--tp-text-scale, 1));
				padding: 6px 8px;
				border-radius: 6px;
			}
			.tp-password-toggle:hover {
				background: color-mix(in oklab, var(--tp-foreground) 8%, transparent);
				color: var(--tp-foreground);
			}
			.tp-candidates {
				display: flex;
				flex-direction: column;
				gap: 8px;
				margin-bottom: 16px;
			}
			.tp-candidate {
				display: flex;
				align-items: center;
				gap: 12px;
				padding: 12px 14px;
				background: color-mix(in oklab, var(--tp-foreground) 4%, transparent);
				border: 1px solid var(--tp-border);
				border-radius: 10px;
				cursor: pointer;
			}
			.tp-candidate:hover {
				background: color-mix(in oklab, var(--tp-foreground) 8%, transparent);
			}
			.tp-candidate input[type="radio"] {
				accent-color: var(--tp-primary);
			}
			/* The username beside a single account's name on the update card. */
			.tp-dim {
				color: var(--tp-muted);
			}
			/* Spans, not divs: Firefox runs a label's generated text together across divs. */
			.tp-candidate .tp-cand-name {
				display: block;
				font-weight: 600;
				font-size: calc(13px * var(--tp-text-scale, 1));
			}
			.tp-candidate .tp-cand-user {
				display: block;
				color: var(--tp-muted);
				font-size: calc(12px * var(--tp-text-scale, 1));
				margin-top: 2px;
			}
			.tp-actions {
				display: flex;
				gap: 10px;
				align-items: center;
				margin-top: 18px;
				position: relative;
			}
			button.tp-btn {
				background: transparent;
				color: var(--tp-foreground);
				border: 1px solid var(--tp-border);
				border-radius: 8px;
				padding: 10px 16px;
				font: inherit;
				font-size: calc(13px * var(--tp-text-scale, 1));
				font-weight: 500;
				cursor: pointer;
				transition:
					background 0.1s ease,
					border-color 0.1s ease;
			}
			.tp-btn:hover {
				background: color-mix(in oklab, var(--tp-foreground) 6%, transparent);
				border-color: color-mix(in oklab, var(--tp-foreground) 24%, transparent);
			}
			button.tp-btn-primary {
				background: var(--tp-primary);
				color: var(--tp-on-primary);
				border: 1px solid var(--tp-primary);
			}
			button.tp-btn-primary:hover {
				background: color-mix(in oklab, var(--tp-primary) 88%, var(--tp-surface));
				border-color: color-mix(in oklab, var(--tp-primary) 88%, var(--tp-surface));
			}
			button.tp-btn-primary:disabled {
				opacity: 0.4;
				cursor: default;
				background: var(--tp-primary);
			}
			.tp-overflow {
				margin-left: auto;
				background: transparent;
				border: 1px solid transparent;
				color: var(--tp-muted);
				cursor: pointer;
				font-size: calc(18px * var(--tp-text-scale, 1));
				padding: 6px 10px;
				border-radius: 8px;
				line-height: 1;
			}
			.tp-overflow:hover {
				background: color-mix(in oklab, var(--tp-foreground) 6%, transparent);
				border-color: var(--tp-border);
				color: var(--tp-foreground);
			}
			.tp-menu {
				position: absolute;
				right: 0;
				bottom: 52px;
				background: var(--tp-surface);
				border: 1px solid var(--tp-border);
				border-radius: 10px;
				padding: 6px;
				box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
				z-index: 1;
				min-width: 160px;
			}
			.tp-menu button {
				background: transparent;
				color: var(--tp-foreground);
				border: 0;
				padding: 9px 12px;
				font: inherit;
				font-size: calc(13px * var(--tp-text-scale, 1));
				cursor: pointer;
				border-radius: 6px;
				width: 100%;
				text-align: left;
			}
			.tp-menu button:hover {
				background: color-mix(in oklab, var(--tp-foreground) 8%, transparent);
			}
`;
