<div align="center">

<img src="src-tauri/icons/128x128@2x.png" alt="Nihao logo" width="128" />

# Nihao

**A free, open-source reader for manga, manhwa, manhua and novels on Windows, based on Mihon.**

<sub>Formerly “Mihon Desktop”, renamed at the Mihon team's request.</sub>

[![Download for Windows](https://img.shields.io/badge/Download-Windows%20x64-F2546B?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/im1majid/Nihao-desktop/releases/latest)
[![Latest release](https://img.shields.io/github/v/release/im1majid/Nihao-desktop?style=for-the-badge&color=F2546B)](https://github.com/im1majid/Nihao-desktop/releases/latest)
[![License](https://img.shields.io/badge/License-Apache%202.0-F2546B?style=for-the-badge)](LICENSE)

</div>

> [!IMPORTANT]
> **Nihao is an unofficial, community-made Windows reader for manga, manhwa, manhua and novels.** It is inspired by and based on the official
> **[Mihon](https://github.com/mihonapp/mihon)** Android application. All credit for the original design, user
> experience and project goes to the **Mihon team and its contributors**; all original rights, trademarks and
> credits (including the Mihon name and logo) belong to them. The Nihao name and logo are this project's own and
> are not Mihon's. This project is **not affiliated with, endorsed by,
> or supported by** the Mihon project. Please don't report issues with this app to the Mihon team.
>
> Extension support on desktop is powered by **[Suwayomi-Server](https://github.com/Suwayomi/Suwayomi-Server)**.
> Many thanks to the Suwayomi team and contributors.

---

## Download

1. Go to the **[latest release](https://github.com/im1majid/Nihao-desktop/releases/latest)**.
2. Under **Assets**, download `Nihao_<version>_x64-setup.exe` (recommended) or the `.msi` installer.
3. Run the installer. It's small (a few MB) and installs for your user only, so no admin rights are needed.
4. Launch **Nihao**. On the **first launch only**, the app downloads its manga engine
   (Suwayomi-Server and an Eclipse Temurin Java runtime, about 230 MB) from their official GitHub releases,
   checks them against pinned SHA-256 checksums, and starts automatically. After that, it starts straight away.

**Requirements:** Windows 10 or 11 (64-bit) and an internet connection for the first launch.
WebView2 is installed automatically if it's missing.

> Windows SmartScreen may warn about an unrecognized app because the installer isn't code-signed.
> Click **More info → Run anyway**. You can check the download against `Checksums.sha256` in the release.

The engine lives in `%APPDATA%\app.nihao.desktop\engine\`. Your library, settings and extensions are kept in
`%APPDATA%\app.nihao.desktop\`.

> **Coming from Mihon Desktop?** Install Nihao and open it once: your library, settings, extensions and engine are
> moved over automatically from the old `app.mihon.desktop` folders. You can then uninstall **Mihon Desktop** from
> Windows Settings → Apps.

## Features

- **Familiar look and feel**: a Dark Teal UI modeled on Mihon, with Mihon's color schemes, icons and strings, in English and Arabic (RTL).
- **Extensions**: Keiyoushi v1.6 extensions through Suwayomi-Server, with English and Arabic sources.
- **Manga, manhwa and manhua**: paged modes for manga (right-to-left or left-to-right) and long-strip mode for webtoons.
- **Novels**: [LNReader](https://github.com/lnreader/lnreader-plugins) plugins run inside the app, from extension stores
  you add by link, just like for comics. The library has separate Comics and Novels sections.
- **A novel reader you design yourself**: Arabic and English fonts or your own font file, any text and background color,
  your own background picture with dimming and blur, spacing and width. Save looks as named sets, switch between them,
  or give one novel its own.
- **Global Search**: searches all your sources at once and shows results as each source answers.
- **Library**: categories, updates, history, local folders and backups.
- **Downloads**: a queue you can pause and cancel, and one page for everything downloaded: see its size, delete one chapter
  or all of them, or open the files in Explorer. How much downloads by itself is set separately for comics and novels.
- **Manga details** laid out like Mihon, with chapter actions and notes.
- **Trackers**: AniList, MyAnimeList and the other trackers Suwayomi supports, with two-way reading progress sync.
- **Reader**: paged and webtoon modes, reader settings, double-click zoom, and a **pop-out reader window** that can stay on top.
- **Settings that stick**: every preference is saved and restored between launches.

### Adding novels

1. Open **Browse → Extensions → Novels** and choose **Extension stores**.
2. Add the link of a `plugins.min.json` list. LNReader's own lists are in the
   [lnreader-plugins](https://github.com/lnreader/lnreader-plugins) repository.
3. Install a plugin from the list, then find it under **Sources**.

Plugins are small programs written by others. Only add stores you trust.

## Tech stack

| Layer | Technology |
| --- | --- |
| Desktop shell | [Tauri v2](https://tauri.app) (Rust) |
| Frontend | React 19, TypeScript, Tailwind CSS 4, Zustand, Vite |
| Storage | SQLite (rusqlite) |
| Extensions engine | [Suwayomi-Server](https://github.com/Suwayomi/Suwayomi-Server) v2.4.2373 on [Eclipse Temurin](https://adoptium.net) JRE 25 |
| Novel plugins | [LNReader plugins](https://github.com/lnreader/lnreader-plugins) on [QuickJS](https://github.com/quickjs-ng/quickjs) |
| Installer | NSIS (`.exe`) and WiX (`.msi`) |

## Building from source

Prerequisites: [Node.js](https://nodejs.org) 20+, [Rust](https://rustup.rs) (stable, MSVC toolchain), and the
[Tauri prerequisites for Windows](https://tauri.app/start/prerequisites/) (Microsoft C++ Build Tools and WebView2).

```powershell
git clone https://github.com/im1majid/Nihao-desktop.git
cd Nihao-desktop
npm install
npm run tauri dev      # run in development
npm run tauri build    # build the installers
```

The installers are written to `src-tauri/target/release/bundle/nsis/` (`.exe`) and `src-tauri/target/release/bundle/msi/` (`.msi`).

The engine isn't part of the repository. A dev build downloads it on first run like a release build does. To skip
the download while developing, you can place an existing install in `src-tauri/resources/suwayomi/`
(`bin/Suwayomi-Server.jar` and `jre/bin/java.exe`); that folder is git-ignored and only used by debug builds.

Releases are built by GitHub Actions (`.github/workflows/release.yml`) when a `v*` tag is pushed.

## License

Nihao is licensed under the [Apache License 2.0](LICENSE), the same license as Mihon. See [NOTICE](NOTICE).

- Strings, color schemes, icons and UI design adapted from [Mihon](https://github.com/mihonapp/mihon)
  are Copyright © Mihon Open Source Project, under the Apache License 2.0.
- [Suwayomi-Server](https://github.com/Suwayomi/Suwayomi-Server) is licensed under the Mozilla Public License 2.0.
  It isn't bundled; the unmodified official release is downloaded on first run.
- [LNReader plugins](https://github.com/lnreader/lnreader-plugins) are licensed under the MIT License. They aren't
  bundled; the ones you install are downloaded from the stores you add.
- The novel reader's fonts come from [Fontsource](https://fontsource.org) and are licensed under the
  [SIL Open Font License 1.1](public/font-licenses.txt).
- [Eclipse Temurin](https://adoptium.net) is licensed under GPLv2 with the Classpath Exception.

Nihao doesn't host or distribute any manga or novels. Content comes from third-party extensions that you choose to install.
