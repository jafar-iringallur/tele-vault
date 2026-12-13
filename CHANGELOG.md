# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Removed

- The one-off photo-date repair script and the compatibility code for face scans made from
  thumbnails.

## [1.2.2] - 2026-12-13

### Changed

- Phone: Trash moved from the bottom bar into Settings. The bar now has Files, People, Starred and
  Settings.

## [1.2.1] - 2026-12-13

### Added

- People strip at the top of the gallery, with a link to all people.
- Tagline on the phone sign-in screen.

## [1.2.0] - 2026-12-13

### Changed

- Visual refresh: deeper dark theme, pill-shaped buttons and search, rounded tiles, menus and sheets.
- Desktop: permanent sidebar. Phone: floating tab bar.

## [1.1.0] - 1.1.7 - 2026-12-13

### Added

- Face recognition on the device (people grouping, naming, merge and split), with people shown in
  the photo viewer.
- People archive and search by name, including in file search.
- Same-person suggestions with a match percentage.
- Rescan one person or one photo again from the original.
- Choose a person's cover photo.
- Photo dates for new uploads are read from EXIF, then the file name, then the file date.

### Changed

- Faces are always read from the original photo, on Wi-Fi only.
- The project is licensed under AGPL-3.0-or-later.

## [1.0.3] - 2026-12-12

### Added

- App lock and folder locks.
- "Share to TeleVault" from other Android apps.

## [1.0.0] - 1.0.2 - 2026-12-12

### Added

- First release: encrypted drive on Telegram and Cloudflare, share links, starred files,
  thumbnails, HEIC support, installable web app and the Android app with camera backup.

[Unreleased]: https://github.com/jafar-iringallur/tele-vault/compare/v1.2.2...HEAD
[1.2.2]: https://github.com/jafar-iringallur/tele-vault/compare/v1.2.1...v1.2.2
[1.2.1]: https://github.com/jafar-iringallur/tele-vault/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/jafar-iringallur/tele-vault/compare/v1.1.7...v1.2.0
[1.1.0]: https://github.com/jafar-iringallur/tele-vault/compare/v1.0.3...v1.1.7
[1.0.3]: https://github.com/jafar-iringallur/tele-vault/compare/v1.0.2...v1.0.3
[1.0.0]: https://github.com/jafar-iringallur/tele-vault/releases/tag/v1.0.2
