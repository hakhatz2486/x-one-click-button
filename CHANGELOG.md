# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [1.3.0] - 2026-12-15

### Added

- Added support for X's new UI, which is being rolled out to some users

### Changed

- In the new UI, the `Unfollow` / `Block` buttons are no longer shown on the follower list because its rows no longer have a "..." menu

### Fixed

- Fixed the 👎️ (Not interested) button being placed above the post header in the old UI after X moved the Grok button to the action bar

## [1.2.1] - 2026-09-20

### Added

- Added support for pressing the 👎️ (Not interested) button on search result posts, where it now selects "This post wasn't helpful"

## [1.2.0] - 2026-09-15

### Added

- Added a one-click `Delete` button on your own posts

## [1.1.0] - 2026-09-15

### Added

- Added a "Not interested in this post" button with a 👎️ (thumbs down) icon on posts

### Fixed

- Fixed the Mute and Block buttons so they no longer appear on your own posts

## [1.0.1] - 2026-07-19

### Changed

- Configure the Greasy Fork script page and update URLs in the metadata

## [1.0.0] - 2026-07-19

### Added

- One-click `Mute` and `Block` buttons on posts
- An `Unfollow` button displayed alongside the native following button on following lists
- `Unfollow` and `Block` buttons for removing followers or blocking accounts on follower lists
- Support for Japanese and English X menus
- Dynamic button injection that follows X page navigation and list rendering
- Safeguards against inverse-action matches, stale menus, and concurrent actions

[1.0.1]: https://github.com/hakhatz2486/x-one-click-button/releases/tag/v1.0.1
[1.0.0]: https://github.com/hakhatz2486/x-one-click-button/releases/tag/v1.0.0
