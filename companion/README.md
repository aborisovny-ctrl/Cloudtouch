# Cloud Touch companion (preview)

This is a private, independent PWA. The gameplay userscript, profile mappings and original regression tests are unchanged. The companion has six preferred profiles, local notes, local JSON backup/restore and diagnostic inspection, a GeForce NOW launcher and a version checker. It does **not** read/write Safari's gameplay settings, inject input, or install scripts. A user-entered installed version is not device detection.

## Build and test

Node 22+, from the repository root: `npm test` then `node scripts/build-companion.cjs`. The build generates `dist/companion` (site) and `dist/script` (original userscript plus SHA-256 manifest). Main is stable; all other branches and pull requests are preview, even if their script version is identical. The build uses the checked-out script version, never the numerically highest version from experimental branches.

The private GitHub Actions workflow builds and uploads two signed-in-download artifacts after tests pass. Artifacts expire after 30 days; use Git history or rerun a build for rollback. No publishing or repository visibility changes are made. The branch's preview version is based on main, not the latest experimental gameplay branch.

## Hosting and install

Deploy only `dist/companion` to an HTTPS static host that you control (private/authenticated if desired). Do not publish the private userscript artifact or store a GitHub personal access token in browser code. Ordinary GitHub Pages from a personal private repository can expose the published site publicly; it is not a private host by default. To deploy automatically, connect a chosen host's Git integration or configure its CI deploy credential as a repository secret after authorizing the provider. Keep the existing site URL and publish the entire build atomically. Configure JavaScript MIME types for .mjs and no-store/revalidation for release.json and sw.js. Keep the service worker path within this app's dedicated origin/scope. The offline shell may remain available locally after signing out; do not host secrets or sensitive data in it.

Open the deployed URL in Safari and add to Home Screen as a web app. The companion checks the online release manifest when opened, foregrounded, or manually checked. Its service worker keeps a coherent cached shell; a new shell activates on reopening when the old worker is no longer used, or via Apply companion update. If the manifest is unavailable, the app explicitly reports that the latest version is unverified. Notes are local and can be exported before reinstalling. The script remains a manual authenticated download/import until a secure compatible update transport is separately configured.

For iPhone validation: install home-screen app, check online/offline, verify updates across two builds on the same URL, export/restore notes, inspect a diagnostic, and open GFN with your original Userscripts setup. Test actual gameplay separately before promoting any gameplay change.
