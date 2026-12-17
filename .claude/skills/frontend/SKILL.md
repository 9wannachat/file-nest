---
name: frontend
description: FileNest React frontend conventions: routing, API client, upload progress, preview, share dialog, states. Use for any change under src/web.
---

# frontend

## When to use
Any UI change.

## Conventions
- Routing: `react-router` in `App.tsx`; protected tree under `Protected` (redirect to `/login` with `state.from`, and `state.expired` after a session ended). Admin and Settings are lazy-loaded; `ErrorBoundary` covers pages.
- Shell: `<main data-scroll-root>` is the only scroll container. Each page renders `<TopBar>`; content ends with `page-end`. Never put `position: fixed` elements inside a glass element (it becomes their containing block). Upload picker, New folder and Sign out come from `useShellActions()`.
- Data: `useApi(path)` / `api()` (returns `failure` for `LoadError`, retries when back online); CSRF header automatic; on 401 the app returns to login.
- Uploads: `useUploadActions().enqueue(files, folderId)`; use `useUploads()` only where progress is shown (it re-renders on every tick); progress/finalize/retry live in `UploadProvider`; Drive reloads on `UPLOADED_EVENT` and `FOLDER_CHANGED_EVENT`.
- Preview: `PreviewViewer` → `/api/files/:id/preview` (img/video/audio, iframe after a HEAD check); non-inline types show download only.
- Share: `ShareDialog` shows Private/Public clearly, member picker, copy and revoke.
- Lists: Drive, Shared, Trash and Search share `FileBrowser`; `FileList` renders only visible rows above 100 items, so rows must keep one height.
- Item actions: `useItemActions(mode, reload, items, loaded, onDetails)` builds the ⋯ menu/sheet, context menu, bulk toolbar and dialogs; `?preview=<id>` deep-links a preview. Keyboard: arrows/Home/End/Enter, Space previews, X or Ctrl/Cmd+Space selects, Shift+arrows extend, Ctrl/Cmd+A, Esc clears, F2 rename, Delete trash.
- Components: shadcn/ui only (`components/ui/*`), tokens for colors, `useTheme()` for theme-aware code. Background refreshes of `/api/me` must use `refreshSilently()`.

## Steps
1. Implement with loading/empty/error states.
2. Add/adjust `tests/web` and, for flows, `e2e/`.
3. `pnpm typecheck && pnpm test:web && pnpm build`.

## Deliverable
Changed components, state coverage, test results, screenshots at 375px and desktop.
