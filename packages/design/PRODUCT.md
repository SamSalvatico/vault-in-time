# Product: Signal Design Tokens

<!-- impeccable:product-schema 1 -->

## Product Purpose

This package supplies shared Signal design tokens for [Vault In Time](../../PRODUCT.md). The web app, the Android companion, and the User Guide use them.

## Capabilities and Constraints

[tokens.json](tokens.json) defines the shared colors, typography, spacing, and corner radii. Run `node scripts/generate-signal-css.mjs` after changing the tokens to regenerate [signal.css](signal.css) for web and the User Guide.

The Android theme reads the tokens directly. Each consumer applies them to its platform controls. The root [DESIGN.md](../../DESIGN.md) describes the shared design system.
