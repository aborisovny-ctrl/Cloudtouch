# Changelog

## Gameplay preview 1.1.77–1.1.86 — sequential versioned improvements
- 1.1.77: Preserve Cyberpunk hold-to-aim preference and release LT normally.
- 1.1.78: Expose toggle/hold aiming in the active Cyberpunk settings.
- 1.1.79: Optional dedicated Fire/RT control, supporting drag-to-aim.
- 1.1.80: Protect manually held RT against delayed release from an earlier double-tap fire gesture.
- 1.1.81: Optional double-tap firing; default remains on.
- 1.1.82: Forever shortcut palette in the optional controller panel, using Blizzard's documented shoulder/D-pad/face-button combinations for backpack, quests, chat, buffs and ability sets.
- 1.1.83: Readable shortcut and paired modifier labels.
- 1.1.84: Expose Cyberpunk native-touch access and gate overlay input when hidden or settings are open.
- 1.1.85: Reject invalid button indices and normalize button values to finite 0–1.
- 1.1.86: Configure Forever stationary inventory hold duration from 450 to 1,000 ms; default 650 ms.
- Every script version was committed separately after a new failing check was reproduced, fixed and the cumulative simulated regression suite passed. Final 126/126. Native browser rendering, cloud transport, remote game actions and real iPhone ergonomics remain unverified.
- Research: Blizzard's Forever gamepad guide; NVIDIA iOS touch and keyboard/mouse support articles; Apple Game Controls HIG and WWDC handheld controls guidance; Microsoft Xbox Accessibility Guideline 107; Android game controller recommended practices; W3C Pointer Events and MDN Gamepad, Touch Events and Page Visibility APIs; CD Projekt Red hacking guidance and Cyberpunk controller references. No companion app or legacy script changes.


## Gameplay preview 1.1.76 — ten sequential gameplay-only cycles
- Foreground input and neutral-output guards, lost capture and reused-pointer cleanup.
- Optional Forever full controller panel, standard menu trigger/stick-click inputs for every game, and overlapping-owner-safe LB+RB / LT+RT controls for Forever's native shortcuts and action bars. Native hold-to-use remains available with the panel open when no overlay input is held. Existing minimal gameplay layout remains the default.
- Expose in-game gain, size, opacity and layout reset; reset also clears imported individual scales. No companion changes. Simulated regression validation only; GFN, actual control reach, game-specific menus, and item activation need device testing.

## Companion 0.2.6 / gameplay preview 1.1.75
- Add per-game drag layout editor, per-control position and size sliders, selected-control reset, and one-time sparse layout application through the existing Files installer. Preserve unrelated game settings and separate profiles. Use Safari-specific launch URL in iOS standalone mode with a copy-link fallback. No native device verification yet.

## Gameplay preview 1.1.74 — WoW Forever inventory hold
- Accept matched native left-click sequences that begin early or occur after a qualified stationary touch release, while restoring the original left down for short taps and drags. Ignore unrelated gamepad reports during a matched hold. No Cyberpunk layout or binding changes.
- Preserve the existing 650 ms minimum, 12 px travel limit, trusted single-touch requirement, verified native mouse templates and 100 ms right-click pulse. Remote item activation requires iPhone/GFN validation. Version 1.1.73 remains a separate unmerged review candidate.

## Companion 0.2.5
- Keep the user-confirmed Files installation workflow and its download fallback; remove the redundant Shortcuts, raw Safari installer, legacy installer and archive links from the UI and remove obsolete installer code. Show one published gameplay version. Move the local profile selector into collapsible notes and keep diagnostics/backup available without clutter. No gameplay changes.

## Companion 0.2.4
- Prepare and validate the published gameplay preview, then share it to Files when supported or download the .user.js file for manual placement in the selected Userscripts directory. No toolbar or Shortcut required. No gameplay changes. iOS file sharing and download behavior still require device validation.

## Companion 0.2.2
- Add one-tap iOS Shortcuts installation, fixed preview URL, in-app setup and recorded-version downgrade guard. No changes to gameplay script bytes. Real iOS folder access and shortcut behavior require device testing.


## Companion 0.2.1 / gameplay preview 1.1.72
- Preserve stable 1.1.28 byte-for-byte. Preview based on the repository's 1.1.70 Retail branch (10da698); only WoW Forever and Cyberpunk on foot/driving remain selectable; newer controls and diagnostics retained. Preview 1.1.72 displays its version in settings and exposes session recovery options for fixed-layout profiles. No input packet, binding or layout changes from 1.1.70.
- Companion restricts active profiles to WoW Forever and Cyberpunk; archived notes and game settings remain stored. Separate stable/preview version status, explicit preview installer and local diagnostic metric summaries. Preview has independent update metadata, not an automatic stable-channel promotion. Device validation pending.


## Unreleased
- Repository setup: normalize the userscript filename, retain the original v1.1.28 blob, document the development process and add regression tests.
- No gameplay changes.

## 1.1.28 — preserved baseline
- Six independent game profiles and existing saved settings.
- WoW hand-mode double-tap item action: 320 ms window, 28 px radius, maximum 10 px travel, maximum 230 ms tap duration, 120 ms RB pulse.
- Native first tap positions the cursor; a qualifying second tap is intercepted.
- Existing camera, controller, diagnostic and session recovery features retained.
- Original source: commit 3cee46ecbc161fdb9fc30b83900219e7f9e63a8d; blob 64b592623d4b09040dc5047448d7b4921a5a5f35.
- Live remote inventory activation remains unverified; Fresh mode suspension neutrality is a known follow-up.

Earlier builds are not committed here; no reconstructed history has been fabricated.
