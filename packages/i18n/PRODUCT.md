# Product: App Language Package

<!-- impeccable:product-schema 1 -->

## Product Purpose

This package provides English and Italian messages and display formatting for the web app and Android companion of [Vault In Time](../../PRODUCT.md).

## Capabilities and Constraints

Both languages share [message keys and placeholders](src/index.ts). English supplies missing messages and serves as the fallback language when a device preference has no match.

Use the shared formatters for amounts and dates. Use exact decimal formatting where a user needs the full value. Stored values and financial calculations belong to the [financial domain package](../domain/PRODUCT.md).
