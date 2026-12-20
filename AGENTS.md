# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A single-file Tampermonkey/Greasy Fork userscript (`x-one-click-button.user.js`) that adds one-click
account-action buttons (Block, Mute, Unfollow, Remove follower, "Not interested in this post") to
X (Twitter)'s web UI. It works by automating clicks through X's own menus and confirmation dialogs
rather than calling any API. There is no build system, package manager, linter, or test suite — the
entire project is the one `.user.js` file plus bilingual docs.

## Development workflow

There are no build/lint/test commands. Development means editing `x-one-click-button.user.js`
directly and verifying behavior manually in a browser:

1. Install a userscript manager (e.g. Tampermonkey) and load this file's contents (or point a local
   file/`@require` at it during development).
2. Reload `x.com` or `twitter.com` and exercise the three surfaces the script targets (on both the
   old and the new UI — see Architecture):
   - A timeline/detail post (`article[data-testid="tweet"]`) — Block/Mute buttons and the
     "Not interested" icon.
   - `/<user>/following` — the Unfollow button next to the native follow-state button.
   - `/<user>/followers` — Unfollow (removes a follower) and Block buttons.
3. Since X's DOM and menu wording change often, always re-verify against the live site after editing
   selectors or keyword lists — there is no automated way to catch breakage.

Releases are published to Greasy Fork (the `@downloadURL`/`@updateURL` metadata point there), not
GitHub Releases — this repo does not use git tags for versioning.

## Architecture

Everything lives inside one IIFE. The core pattern is: **find the native "..." menu button → open it →
find a menu item matching known keywords → click it → optionally click the confirmation dialog that
X shows.** This same `executeAction`/`executeCurrentMenuAction` flow is reused for every menu-driven
action (block, mute, unfollow-from-followers-list, remove-follower, not-interested).

- **Old UI vs new UI.** X serves two DOMs side by side (an A/B rollout; which one you get can change
  between page loads, even for the same account). The old UI has `data-testid` attributes
  (`tweet`, `caret`, `UserCell`, `confirmationSheetConfirm`, ...). The new UI has almost none and is
  built from `data-slot="xds-*"` components with Tailwind classes. There is no global UI flag:
  each `get*` helper (`getUnprocessedPosts`, `getPostMenuButton`, `getGrokButton`,
  `getCurrentUserHandle`, `getTweetAuthorHandle`, `getNativeUnfollowButton`, `getConfirmButton`)
  tries the old-UI selector first and falls back to a structural new-UI selector. New-UI selectors
  deliberately avoid `aria-label` text because it is localized (and the Grok button's label no longer
  contains "grok"). Key new-UI facts:
  - A post is an `article` without `data-testid` that contains
    `button[data-slot="xds-menu-trigger"][aria-haspopup="menu"]`; the first such button in DOM order is
    the header "..." menu (repost/share are later), and the Grok button is the other
    `button[data-slot="xds-button"]` in the same parent. A repost is an outer `article` (with the
    "reposted" header) wrapping the real post's `article`, so only articles whose first menu trigger's
    `closest("article")` is themselves count as posts; otherwise buttons are inserted twice.
  - Confirmation dialogs are `[role="dialog"][data-slot="xds-modal-surface"]` with Cancel then Confirm,
    so `clickAndConfirm` waits for a new dialog and clicks its last `xds-button`.
  - The sidebar account menu is not inside `header` (the `header` avatar button is a hidden mobile-width
    element without `aria-haspopup`), so `getCurrentUserHandle` takes the first
    `button[aria-haspopup="menu"] img[alt^="@"]` outside any `article`.
  - List rows are `main section li[data-index]` with no identifying id (the former
    `urt:following:<handle>` id is gone as of 2026-12), so the list type comes from `location.pathname`.
    Following-list rows have no "..." menu, only the native `button[aria-haspopup="dialog"]` inside an
    `inline-grid` wrapper; follower-list rows have a "..." (`xds-menu-trigger`) menu with
    "このフォロワーを削除" and Block. Ads and the "Following" home tab have no "このポストに興味がない" item.
- **`ACTION_CONFIG`** is the single source of truth per action: the Japanese/English keywords to match
  in `[role="menuitem"]` text, keywords that must be *excluded* (to avoid matching the inverse action,
  e.g. "Unblock" containing "Block"), whether X shows a confirmation dialog for it,
  `keepTargetInteractive` (skip the success fade-out so the row stays clickable; set for `unfollow` so the
  user can re-follow right away), and the hover colors used by the injected buttons. Adding a new menu-driven action starts here.
  The menu itself is still `[role="menu"]`/`[role="menuitem"]` with the same wording in both UIs.
- **`executeAction(menuBtn, actionType)`** clicks `menuBtn`, waits for a *newly opened* `[role="menu"]`
  via `waitForNewElement` (which diffs against elements already visible before the click, so stale
  menus from other open dropdowns are ignored), matches an item by keyword, and clicks it — then, if
  `needsConfirm`, hands off to `clickAndConfirm`, which waits for a newly-appeared
  `confirmationSheetConfirm` button (old UI) or `xds-modal-surface` dialog (new UI) and confirms it.
  Callers pass a `getMenuButton` function rather than an element so the button is re-queried at click
  time (React may have replaced it since injection).
- **`executeUnfollowButton`** is the one action that bypasses the menu flow entirely: the "Following"
  list page exposes a native unfollow button directly (`getNativeUnfollowButton`), so this
  just clicks it and confirms.
- **Button creation** has two variants sharing the same click/disable/success/failure lifecycle logic:
  `createActionButton` (bordered pill button with text, used for Block/Mute/Unfollow) and
  `createIconActionButton` (circular icon-only button styled to match X's native reply/like/share
  icons, currently used only for "Not interested"). Both mark themselves `custom-btn-<actionType>` and
  the global `actionInProgress` flag plus a `document.querySelectorAll('button[class^="custom-btn-"]')`
  disable-all-during-action guard is shared across variants to prevent concurrent actions.
  `createActionButton` takes an optional `{ waitForReset }`; when its promise resolves after a success,
  the button returns from "Done" to its initial state. The following-list `Unfollow` passes
  `waitForRefollow(cell)`, which waits for the native unfollow button to disappear and then reappear
  (the user re-followed via X's own button).
- **`addActionButtons()`** is the injection entry point, called on initial load and re-scheduled (via
  `requestAnimationFrame`, deduped by `addButtonsScheduled`) whenever a `MutationObserver` on
  `document.body` sees added nodes. It has three independent sections:
  1. Posts (both UIs, via `getUnprocessedPosts`): skips posts already marked `data-custom-action-added`,
     inserts Block/Mute before the post's "..." menu button, then places the "Not interested" icon via
     `placeNotInterestedButton` immediately before the Grok button found by `getGrokButton` (in the
     new UI it sits in the same container as the menu button; in the old UI it is in a sibling DOM
     branch). Falls back to right before Mute if no Grok button is found — X does not always render one.
  2. Old-UI follow/follower list cells (`[data-testid="UserCell"]`): behavior branches on
     `location.pathname` (`following` vs `followers` vs other list pages), since the "following" list
     has a different native control than everywhere else, and existing buttons from a prior SPA
     navigation must be detected and swapped when the page type changes without a full reload.
  3. New-UI following/follower list rows (`main section li[data-index]`, only when the path ends in
     `following` or `followers`): on the following list, adds `Unfollow` next to the native button's
     `inline-grid` wrapper (inserting inside the grid stacks it vertically); on the follower list, adds
     `Unfollow` (remove follower) and `Block` before the row's "..." menu. The guard is the presence of
     the custom button rather than the attribute; as of 2026-12 the virtualized list recreates `li`
     elements instead of reusing them, but the guard is kept in case that changes.
- The `data-custom-action-added` attribute is the reprocessing guard (per tweet/cell) and also doubles
  as the marker `createActionButton`/`createIconActionButton` walk up to when fading out the
  completed container on success.

## Docs conventions

`README.md`/`CHANGELOG.md` (English) and `README-ja.md`/`CHANGELOG-ja.md` (Japanese) are maintained in
parallel — check both when documenting a user-facing change, but confirm with the user which language(s)
they want updated before editing, since English and Japanese docs have been intentionally updated
independently before.
