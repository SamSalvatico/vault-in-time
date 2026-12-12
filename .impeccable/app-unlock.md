# Desktop app unlock

Mode: Operate. Extend the existing Signal interface without changing its visual system.

## Direction contract

THESIS: Give the user one clear PIN task before showing financial records. Keep record navigation behind the lock.

OWN-WORLD: Use the existing canvas, white surface, graphite action, [desktop type roles](../apps/web/src/desktop-type.css), field labels, feedback, and Vault In Time wordmark.

STORY: On first use, create a six-digit PIN. On later visits, enter the PIN. Explain delays and recovery without showing financial details.

FIRST VIEWPORT: A single compact form centered in the available viewport. Place the existing wordmark above the heading, instructions, labeled inputs, and submit action. Settings places App unlock before backup controls.

FORM: One native password input per PIN, numeric keyboard hint, explicit confirmation during setup or change. No separate digit boxes. seed: none (pinned), extending the approved existing app interface.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

Preserve DESIGN.md and its tokens. Capture desktop and narrow browser viewports and review the built states before completion.

## Finish review

Disposition: ship. The independent reviewer found no material visual fixes in the seven captures under `.impeccable/review/`. Captures cover setup, unlock, PIN change, cooldown, and storage failure at 1440 × 900 and 390 × 844. The browser reported no script errors or horizontal overflow during capture.

The review compared the extension with the existing Signal design system. No external quality reference board was supplied. DESIGN.md and `.impeccable/design.json` were preserved. The hook reported pre-existing timestamp drift between those files; this feature does not change the design system. No shipping raster assets were added.
