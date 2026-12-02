# Cloud Touch

Private, personal multi-game touchscreen userscript for GeForce NOW in Safari. For personal use only; all gameplay analysis stays local unless manually shared.

## Baseline
v1.1.28 is preserved without changes to source bytes. Original upload: [3cee46e](https://github.com/aborisovny-ctrl/Cloudtouch/commit/3cee46ecbc161fdb9fc30b83900219e7f9e63a8d). The canonical installation file is `Cloud-Touch.user.js`. Because this repository is private, download it while signed in and import it through your userscript manager; an unauthenticated raw URL may not work. Disable older copies to prevent duplicate overlays.

## Profiles
- WoW Forever (`wow`)
- Starfield (`starfield`)
- The Witcher 3 (`witcher`)
- Cyberpunk 2077 on foot (`cyberpunk`)
- Cyberpunk 2077 driving (`cyberdrive`)
- Universal Xbox (`standard`)

Keep each profile's storage keys, custom positions, settings and mappings compatible. Do not remove a profile without explicit approval.

## Development
- `main`: stable baseline; no experimental gameplay changes.
- `dev`: future development and device testing; open a PR into main only after regression tests and manual gameplay validation.
- Increment the userscript version for code changes; keep diagnostic version and filename in sync.
- Update CHANGELOG.md with changes, known limitations and testing status.
- Preserve previous builds through Git history. Do not force-push.
- Keep personal diagnostic exports and credentials out of commits.

## Testing
Node.js 22 or newer, no dependencies. Run `npm test` or `node --test tests/regression.test.cjs`.
The tests instrument the script only in an isolated VM with simulated browser APIs. They verify syntax, profile loading, settings, controller reset, inventory tap routing and steering, not actual Safari event ordering or remote game input.
Before promoting a gameplay change, verify all six layouts and controls on device, especially WoW action bars, inventory, camera and session recovery; Cyberpunk aim, double-tap fire, driving and dialogue; and native menus.

## Known limitations
Dev v1.1.38 integrates the Action button bridge in the single Cloud Touch script, initialized after the normal HUD and recovery code. No probe script is needed. Assign Toggle Reduce Motion to Action button, then select a mode under Touch settings → iPhone Action button (Cyberpunk on foot). Off by default, with signal count and last result. Any Reduce Motion change can trigger an enabled action; restore accessibility preference with feature off. Rotation and shortcut compatibility require device testing.
Dev v1.1.37 temporarily restores v1.1.35 source after a reported rotation/control visibility regression on v1.1.36. The Action button bridge is removed pending isolation of the problem. Disable its shortcut for the recovery test; restore preferred Reduce Motion. Device verification is pending.
Dev v1.1.35 improves Cyberpunk fine steering and aim response, preserves saved layout, and adds local aim/fire counters. Previous default tuning migrates once; custom non-default settings remain. Device testing is required.
Dev v1.1.34 tries a stationary hold of 500 ms followed by release for right mouse input in WoW. Short taps and double taps remain native; manual Interact is unchanged. Synthetic events are untrusted and remote forwarding is not proven. Hand mode remains removed. The v1.1.29 development candidate fixes Fresh reporting neutrality during suspension; device validation is required before merging into main. No static UI protection zones should be reintroduced without approval.

## Personal live gameplay analysis (dev v1.1.30)
In Safari, open Touch settings → Advanced → Live gameplay analysis → Start recording. Close settings, play normally, and tap the flag when an issue occurs. A passive indicator updates every two seconds. Reopen settings for the latest evidence and proposed tests, then Stop and Save JSON. Share the file manually for deeper analysis; do not commit recordings. Analysis uses up to five comparable active samples and deliberately excludes reset/background/settings windows. The recorder is opt-in, bounded to 20 minutes, and uses no network upload. Local polling and video counters cannot prove remote input or see the game screen. No automatic control tuning is performed.

## Private iPhone update shortcut
Use Apple's Shortcuts app to update the installed file without publishing this repository. This is a device-side setup, not an embedded userscript updater. Do not put a token in JavaScript, a URL, a commit, a shared shortcut, or a diagnostics report.

1. In Userscripts, verify its chosen scripts directory and the exact existing Cloud Touch filename. Back up the current file outside that directory and ensure only one Cloud Touch copy is enabled.
2. On GitHub, create an expiring fine-grained personal access token scoped to Cloudtouch only, with Contents read-only (Metadata read-only is automatic). Keep it private. Revoke it if exposed.
3. Create a personal shortcut named Cloud Touch Update. Add URL: https://api.github.com/repos/aborisovny-ctrl/Cloudtouch/contents/Cloud-Touch.user.js?ref=dev
4. Add Get Contents of URL, GET, with headers Accept: application/vnd.github.raw+json and Authorization: Bearer followed by the private token. Use the token only in the personal shortcut; never share it. Keep the shortcut private, including any synced copy.
5. Convert the result with Get Text from Input and save it as a variable Candidate. Match Text against the following anchored regex (no quotes):
   
       (?s)\A// ==UserScript==\r?\n(?=.{0,2000}// @namespace\s+local\.wow\.touch\s)(?=.{0,2000}// @version\s+\d+\.\d+\.\d+\s).*// ==/UserScript==.*\}\)\(\);\s*\z
   
   If Match Text has no value, show a failure notification and Stop This Shortcut. This guards against accidentally saving an error response; it is not a cryptographic integrity check.
6. Use Get File from Folder to read the existing installed filename from the selected Userscripts directory. Convert to text. If it equals Candidate, stop (already current). For extra safety, keep a backup outside the scripts directory before overwriting.
7. Set Name of Candidate to the exact installed filename (normally Cloud-Touch.user.js). Save File to the chosen scripts directory, Ask Where to Save off, Overwrite If File Exists on. Use Candidate, not the regex match or the old file. If your chosen folder cannot be accessed without a prompt, change the workflow or run manually.
8. Test once while not streaming. Verify there is one installed script and its version matches dev. Then create a Time of Day personal automation in Shortcuts, Run Immediately, running Cloud Touch Update daily when not playing. Refresh or reopen the game page only when ready to load the new code. Never automatically refresh an active game.
9. Renew the token at expiration, or restore the backed-up file if necessary. This tracks the experimental dev branch, not just stable releases. To opt out, disable the automation.

The API endpoint and read-only token approach are documented by GitHub; on-device folder access and unattended execution still need testing. Do not add unauthenticated updateURL/downloadURL metadata for this private repository as a substitute for authenticated access. No credential is committed and no repository visibility change is needed.
