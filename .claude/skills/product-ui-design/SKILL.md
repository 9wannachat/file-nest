---
name: product-ui-design
description: FileNest's own visual and interaction design: Drive, Share dialog, Storage Admin. Use when designing or restyling UI.
---

# product-ui-design

## When to use
New screens, layout changes, visual polish.

## Design language
- Name **FileNest**; logo `public/icons/favicon.svg` (replace with the owner's logo and run `pnpm icons`).
- shadcn/ui (new-york) on Tailwind v4 tokens in `src/web/index.css`: graphite neutrals, teal `--primary` as the only accent, `bg-selected` for selection, `text-file-*` for file icons, `--success`/`--destructive`, and `text-warning-strong` for warning icons and text (`--warning` is a fill only). Never hard-code colors; check both themes and AA contrast.
- Glass (`glass`, `glass-strong`) only on surfaces that content scrolls under: top bar, bottom navigation, menus, sheets, upload dock, selection toolbar. It is opaque without blur support or with reduced transparency. Content itself is flat: lines and spacing before cards.
- Layers: `z-bar` < `z-nav` < `z-dock` < `z-selection`. Motion: `--motion-fast/base/slow`; reduced motion is handled in `index.css`.
- Desktop: sidebar (open from 1024px, icon rail on tablets, remembered in the `sidebar_state` cookie), sticky `TopBar` per page with breadcrumb and ⌘K search, toolbar Filter · Sort · Details · View · New, 40px rows, details panel beside the list.
- Phones: bottom navigation (Files, Shared, ＋, Search, Menu), 56px rows, ⋯ or long-press opens the actions sheet, the selection toolbar replaces the navigation, dialogs are bottom sheets, preview is full screen. Every gesture also has a button.
- Touch targets are at least 44px on phones and coarse pointers (`tap-target`). The root font is below 16px, so use px, not rem, for minimum sizes.
- Share dialog: members first, then “General access” Select (Restricted / Anyone with the link) with lock/globe icon, copy link and optional password.
- Storage Admin: status banner stating where new uploads go; per-target badges (Receiving new files / Accepting / Read-only / Healthy / Check failed / Secrets missing).

## Steps
1. Sketch states (loading/empty/error/offline) before visuals.
2. Reuse `components/ui/*`; extend variants instead of one-off styles.
3. Verify with `responsive-audit` and `ux-verification`.

## Deliverable
Screens/components with rationale and screenshots.
