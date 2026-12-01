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
Dev v1.1.32 removes hand mode and integrates experimental synthetic right-button pointer/mouse events into normal WoW gameplay. Single taps pass through; a camera-claimed second gesture is not a right click. They are untrusted and GeForce NOW may ignore them. Remote item activation is not proven by local tests. The stable baseline still uses RB. The v1.1.29 development candidate fixes Fresh reporting neutrality during suspension; device validation is required before merging into main. No static UI protection zones should be reintroduced without approval.

## Personal live gameplay analysis (dev v1.1.30)
In Safari, open Touch settings → Advanced → Live gameplay analysis → Start recording. Close settings, play normally, and tap the flag when an issue occurs. A passive indicator updates every two seconds. Reopen settings for the latest evidence and proposed tests, then Stop and Save JSON. Share the file manually for deeper analysis; do not commit recordings. Analysis uses up to five comparable active samples and deliberately excludes reset/background/settings windows. The recorder is opt-in, bounded to 20 minutes, and uses no network upload. Local polling and video counters cannot prove remote input or see the game screen. No automatic control tuning is performed.
