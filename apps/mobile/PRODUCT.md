# Product: Android Companion

<!-- impeccable:product-schema 1 -->

## Platform

android

## Product Purpose

This workspace provides the native Android companion for the [Vault In Time](../../PRODUCT.md).
Shared users, terminology, capabilities, and product principles are recorded there.

## Operating Context

The app keeps its financial SQLite database on the device and works offline.
It uses React Native, Expo, and React Native Paper. The configured shipping platform is Android; iOS is not configured.
Google sign-in is optional for Drive sync. It does not replace app unlock or the encrypted-sync recovery secret.

## Capabilities and Constraints

The main destinations are Overview, Records, and Settings. Records contains Prices.
Settings gives access to Google Drive sync, backup import and export, and App unlock.
Keep the existing OS-based app unlock and covered drafts. Desktop API PIN sessions do not protect this separate database.
Sync connects configured replicas. Conflicts can require an owner decision.
Preserve the current financial calculations, date meaning, and recovery workflows.

## Accessibility & Inclusion

Respect Android system Back, safe areas, keyboard insets, font scaling, and accessibility labels.
Native interaction must be checked on an Android emulator or device. A browser preview does not verify keyboard or gesture behavior.

## Evidence on Hand

`app.json` declares Android support. `src/theme.ts` implements the light and dark Material themes.
[Android companion design](../../docs/android-companion-design.md) records the product scope.
[Mobile app unlock](../../docs/mobile-app-unlock-design.md) records the local access design.
[DESIGN.md](../../DESIGN.md) records the shared Signal design.
[Android Records and Prices](.impeccable/surfaces/src-screens-records-tsx.md) records the approved direction for the next pilot.
