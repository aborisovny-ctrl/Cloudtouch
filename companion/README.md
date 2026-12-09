# Cloud Touch companion

This is an independent PWA. The legacy stable gameplay userscript is unchanged for rollback; preview restricts active profiles to WoW Forever and Cyberpunk and is based on v1.1.70 and includes a visible version label and accessible recovery settings for all profiles. Separate regression suites cover both. The companion has three active profiles (WoW Forever and Cyberpunk on foot/driving), local notes, local JSON backup/restore and diagnostic inspection, a GeForce NOW launcher and a version checker. It does **not** read/write Safari's gameplay settings, inject input, or install scripts. A user-entered installed version is not device detection.

## Build and test

Node 22+, from the repository root: `npm test` then `node scripts/build-companion.cjs`. The build generates `dist/companion` (site) and `dist/script` (original userscript plus SHA-256 manifest). Main is stable; all other branches and pull requests are preview, even if their script version is identical. The build uses the checked-out script version, never the numerically highest version from experimental branches.

The GitHub Actions build workflow builds and uploads two signed-in-download artifacts after tests pass. Artifacts expire after 30 days; use Git history or rerun a build for rollback. The build workflow itself does not publish the site. The branch's preview version is based on main, not the latest experimental gameplay branch.

## Hosting and install

The repository is now public. In repository Settings → Pages, set Source to GitHub Actions. The Deploy Cloud Touch workflow tests and builds main, publishes the companion at https://aborisovny-ctrl.github.io/Cloudtouch/ and generates stable .meta.js and .user.js endpoints with update/download metadata. The original gameplay source is not modified. The separately labeled preview script is built from the committed preview/Cloud-Touch.user.js file and published at /Cloudtouch/preview/Cloud-Touch.user.js with its own update/download endpoints. Stable users never automatically move to preview. Do not install the stable script over a newer development build; verify the version first. In Safari, visit the installer URL and use the Userscripts extension prompt. Future remote update checks are supported by compatible script managers, but timing and automatic installation depend on the manager version/settings. Keep only one copy active. No credentials are needed or embedded. GitHub Pages is public; never add personal diagnostics or secrets.

Open the deployed URL in Safari and add to Home Screen as a web app. The companion checks the online release manifest when opened, foregrounded, or manually checked. Its service worker keeps a coherent cached shell; a new shell activates on reopening when the old worker is no longer used, or via Apply companion update. If the manifest is unavailable, the app explicitly reports that the latest version is unverified. Notes are local and can be exported before reinstalling. The script's published copy supports remote update checks; installation and update behavior must be verified on the device.

For iPhone validation: install home-screen app, check online/offline, verify updates across two builds on the same URL, export/restore notes, inspect a diagnostic, and open GFN with your original Userscripts setup. Test actual gameplay separately before promoting any gameplay change.


## iPhone one-tap script installation (0.2.2)
The Updates section launches the user-created iOS shortcut **Cloud Touch Update** using the documented shortcuts://run-shortcut URL. The shortcut pins the public preview URL and an explicitly authorized Userscripts directory; see the on-screen one-time setup. No external URL, file path or script content is passed through the URL scheme. The app blocks installation when its release check fails, the recorded local version is unknown or the recorded local version exceeds the published preview. The shortcut must validate the download before overwriting the exact filename; the user must verify the saved file and actual game version. No automatic install confirmation, background execution or direct PWA filesystem access. No gameplay changes.
