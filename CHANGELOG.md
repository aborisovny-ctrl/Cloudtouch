# Changelog

## Companion 0.4.31 · Preview 1.1.221
- Replace the dedicated thumb camera with screen swipe for Forever EUI. Adjust horizontal response independently and keep existing button calibration.

## Companion 0.4.30 · Preview 1.1.220
- Use the silver doorway, framed sparkle and wing for the WoW Forever EUI controls. No layout changes.

## Companion 0.4.29 · Preview 1.1.219
- WoW Forever integrates auto-run into the movement stick. Refresh Escape, Use and Jump icons and enable hold to right-click on matching preset setup. No EUI import needed for v18 users.

## Companion 0.4.28 · Preview 1.1.218 · Right-thumb v18
- Add four out-of-combat slots on Bar 3. Hide empty items, group bag and menu under health, move jump and interact up and place camera above the two combat rows. Use faint touch glyphs.

## Companion 0.4.27 · Preview 1.1.217 · Right-thumb v17
- Raise combat grid above the optional lower-right camera. Add bounded turns, direct keyboard zones and calibration. Keep stance position unchanged.

## Companion 0.4.26 · Preview 1.1.216
- Copy the four existing Right-thumb v16 codes directly in the WoW Forever overlay. The overlay and companion each remember the last successful copy on that device. EUI still handles the import.

## Companion 0.4.25 · Right-thumb v16 · Preview 1.1.215
- Use graphite and silver for frames and touch controls. Reduce chat and XP width, group quests with a larger minimap and hide both duplicate cooldown rows. Action bar timers remain enabled.

## Companion 0.4.24 · Right-thumb v15
- Prioritize the four short imports. Anchor the spell and item rows from bottom center, start slot 1 at bottom right, shift the clock below the stream warning, align XP to chat, and separate quests from buffs. Gameplay script unchanged.

## Companion 0.4.23 · Right-thumb v14 import recovery
- Add four independently compressed module imports, length and suffix checks, and a local paste comparison. Full v14 and the gameplay script are unchanged.

## Companion 0.4.22 · Right-thumb v14
- Put up to 12 timed buffs and 16 debuffs on either side of the toolbar. Track Flurry and Enrage beside Utility. Keep gameplay script 1.1.214.

## Companion 0.4.21 · Right-thumb v13
- Match the round minimap and combat meter to the slate and gold touch controls. Keep the v12 layout and gameplay script 1.1.214.

## Companion 0.4.20 · Right-thumb v12 · Preview 1.1.214
- Pair the potion and food slots with a backpack and eight icon shortcuts in WoW Forever. Bind B to Toggle All Bags and test the script before hiding both Blizzard bars. Right-thumb v11 remains available under Other EUI layouts.

## Companion 0.4.19 · Right-thumb v11
- Add two visible consumable slots on Action Bar 2 beneath the left half of the spell grid. Place a health potion on the left and food on the right in WoW. Existing item assignments are untouched. Gameplay remains 1.1.213.

## Companion 0.4.18 · Right-thumb v10
- Remove the quest tracker background, border and divider. Show the scrollbar on hover. Lower chat opacity from 69% to 22% and soften the tabs. Retain size 14 and gameplay 1.1.213.

## Companion 0.4.17 · Right-thumb v9 · Gameplay 1.1.213
- Match chat and quest tracker at size 14 with translucent slate gradients, soft brass lines and teal accents. Keep v8 geometry and controls. Existing Right-thumb users can import the new EUI profile alone.

## Companion 0.4.16 · Right-thumb v8 · Gameplay 1.1.212
- Anchor health, secondary frames, resources and cooldown rows near the bottom. Move stances down and left. Match circular icons with soft brass trim and a translucent teal player bar. Keep native action slots and v7 script compatibility.

## Companion 0.4.15 · Forever Right-thumb v7 · Gameplay 1.1.211
- Add a 6 × 2 native EUI main bar with round spell icons, brass outlines and cooldown text. The matching script keeps Esc and movement while hiding duplicate spell buttons. Switch back in the Warrior editor without losing bindings or spell choices. Both v6 presets remain available.

## Companion 0.4.14 · Gameplay 1.1.210
- On a Picture in Picture tap, temporarily clear the selected video’s disablePictureInPicture preference before checking Safari support. Restore it after exit or failure. Respect page permissions and report the browser error if entry fails.

## Companion 0.4.13 · Gameplay 1.1.209
- Verify Safari Picture in Picture transitions and retry with the standard API. Detect URL videos and open player components. For canvas-only streams, offer a temporary muted local video on request and release its track on exit. Background sessions can still disconnect.
- Simplify Play, Setup and EUI. Keep layout editing, backups, and both v6 presets. Remove the recorder, diagnostics, notes editor, command library and duplicate settings. Keep existing bindings and stored calibration.

## Companion 0.4.12 · Forever v6
- Align portrait-free frames with resources, move player auras to either side of the toolbar and disable the redundant missing-buff reminder. Use profile-wide 20px chat text, a stable dark background, 19px quest titles and a 168px minimap. Widen XP and enlarge stance targets and cooldown timers. Preview 1.1.208, the companion and EUI use slate backgrounds with brass edges. The minimap has larger labels and hides coordinates.


## Preview 1.1.207 and Companion 0.4.11 · Forever v5
- Staggered Compact controls with a bottom menu clearance, smaller visual rings and full touch targets. Start empty to select learned spells in the companion. The draft is saved locally.
- Lowered health and aligned rage. Combat-only damage meter, lighter chat and clearer quest text. Import a new v5 profile in EUI. Spell assignments and Blizzard menu scaling remain in game.


## Preview 1.1.206 and Companion 0.4.10 · Forever Warrior
- Added optional Picture in Picture before switching apps and a playback retry for a paused live stream on return. Safari support and server session retention vary.
- Compact fits every enabled slot on one screen. Keyboard and controller bindings stay in the editor. Redrawn outlines replace gameplay labels.
- In Move controls, tap a spell to deactivate it or drag to move it. Visibility changes reflow all spell positions. Restore spells in Settings → Warrior action bars & Esc.
- Import Minimal v4 for two native EUI cooldown rows. Check spell assignments in Cooldown Manager and set each chat tab’s font size in WoW. Visible v4 retains three action bars for checking bindings.
- Local Node tests cover both exports, input and layout. Safari, GeForce NOW and live EUI imports still need device verification.

## Companion 0.3.0 — iPhone play hub
- Separate Play, Controls and Setup into focused mobile views. Provide a direct Safari launch, a normal App Store Userscripts setup guide, and clearly distinguish recorded from verified script versions.
- Add a WoW right-thumb overlay preset for Retail and Forever, landscape aspect previews and approximate overlap feedback. Keep individual layout changes and archived notes compatible with existing backups.
- Preserve both gameplay scripts byte for byte. The companion prepares a layout-configured copy on request; live WoW input and Safari extension behavior still require device verification.

## Gameplay preview 1.1.195 — collapsible top toolbar
- Start all profiles with the top toolbar collapsed to a subtle chevron tab. Tap to show or hide the existing controls; hidden buttons have no touch hitboxes. The tab has a 44×40 CSS pixel target and a small translucent visual indicator.
- Collapse after connecting/disconnecting, changing native touch mode, opening/closing settings via the gear, or finishing layout editing. Finish editing remains accessible even with the toolbar collapsed. Hide the native-mode text hint while collapsed. No gameplay bindings, camera settings, or saved layout changes.
- Add toolbar state and visibility regression checks; real iPhone appearance and touch delivery require device verification.

## Gameplay preview 1.1.194 — Retail interface setup library
- Replace unsuccessful auto-typing with a copy-only, step-by-step Retail guide for Bartender4, ConsolePort, Leatrix Plus, Bagnon and Blizzard Edit Mode/damage meter. Guard Lua edits to the copied profile and out-of-combat use; one command per step, at most 255 characters. Manual steps for version-dependent settings. Keep custom import copying for both WoW profiles. No automated execution.
- Add structural regression coverage. Actual addon changes and clipboard delivery require in-game verification.

## Gameplay preview 1.1.193 — manual chat entry
- Integrate the experimental chat-entry helper into WoW Forever and Retail settings. User-triggered insertion requires an explicitly tapped, focused, visible, labeled native text field; excludes account/authentication fields and never submits Enter. Times out after 15 seconds or cancels on leaving the page/settings/profile changes.
- Clipboard fallback supports long addon import text; experimental insertion is limited to single-line 255-character commands. No new toolbar buttons, raw keyboard packet generation, or typed-text storage/diagnostics. Gameplay controls remain neutral in native mode. Source regression checks added; CI and live remote input verification pending.

## Gameplay preview 1.1.192 — remove screen recovery
- Remove the session recovery panel, automatic Back to Game clicks, prompt and stream recovery polling, recovery overlay, and screen wake-lock functionality for every active profile. Remove retired preferences on profile load.
- Preserve manual GeForce NOW resume, lifecycle input reset, diagnostic reporting and normal layout resizing. No control mappings or companion changes. Updated source regression checks; full CI and device validation pending.

## Gameplay preview 1.1.191 — WoW Retail restored
- Restore Retail as an independent selectable profile in gameplay and companion layout/notes. Reuse the current WoW essential controls, native left drag and stationary right-click, with separate storage and initial Forever calibration. Keep Cyberpunk and stable script unchanged.
- Update existing profile assertions and add independent settings/layout regression checks. Full Node CI and actual iPhone/GeForce NOW gameplay require verification.

## Gameplay preview 1.1.190 — native left drag and stationary right-click
- One-time WoW Forever migration from screen swipe to existing native GeForce NOW camera mode, retaining saved control positions and calibration; other explicitly selected camera modes remain unchanged. Screen swipe is still selectable. Gameplay buttons remain enabled.
- Preserve native left-down through a drag when an early complete mouse pair was buffered; release left-up on finger lift, cancellation, reset or safety timeout. Stationary hold-to-right-click and short left-click remain unchanged.
- Six new simulated checks, including default native touch routing, migration, mouse down/move/up ordering, and cancellation in native and optional screen-swipe modes. All 236 simulated checks passed. No companion or Cyberpunk changes. Actual native camera, inventory and interface drag behavior depends on GeForce NOW and game input support and needs device validation.

## Gameplay preview 1.1.189 — stationary hold right-click only
- Preserve an early verified native left-click pair until touch release; a qualified stationary hold emits one right-click pair, while short taps restore the original left pair and cancellation discards it. Refresh the generated timestamps to account for the buffered interval.
- Five focused checks added, including the actual registered touch listeners with simulated trusted events. All 230 simulated regression checks passed. No camera, layout, companion or legacy changes. The separate unfinished 1.1.188 branch was not merged. Actual iPhone/GeForce NOW recognition still needs device validation.

## Gameplay preview 1.1.187 — essential controls and precise native mouse touch
- Remove the full Xbox-style controller panel, shortcut palettes, optional targeting/modifier controls, generic D-pad extras and their toolbar entry points. Keep functional gameplay controls, existing layout preferences and controller transport.
- Shared eye toggle exposes native mouse/touch interaction for all profiles; gamepad output stays neutral while the overlay is hidden. Forever inventory hold remains available in native mode.
- Improve Forever tap-versus-camera separation using an adjustable 4–16 px tap tolerance (default 8 px); match verified inventory mouse positions against the initial and current fingertip, and discard unmatched buffered mouse-down on timeout.
- Direct Cyberpunk weapon-wheel hold and drag replaces the separate context toolbar. Fire is shown only by explicit preference or when double-tap firing is disabled. Remove Xbox prompt labels from visible controls.
- 15 obsolete controller UI tests retired, 14 focused checks added, related assertions updated. 225/225 simulated regression checks passed. Actual iPhone Safari touch accuracy and GeForce NOW remote input still require device validation. Companion layout catalog and legacy script unchanged.

## Gameplay preview 1.1.87–1.1.186 — 100 sequential versioned cycles
- 1.1.87–1.1.96: Independent manual/gesture fire ownership; neutral hidden output; reused touch/pointer cleanup; finite axes; saved-layout revision and ownership validation.
- 1.1.97–1.1.106: Inventory release timeout, duplicate touchend protection, saved anchor/size/opacity validation, snapshot isolation and malformed input handling.
- 1.1.107–1.1.116: Independent steering calibration, camera inversion, aim tuning, optional persistent fire, fade and minimum digital tap duration.
- 1.1.117–1.1.126: Discard unmatched buffered mouse-down, optional inventory hold, camera and Interact remapping, auto-run steering, configurable hold drift, individual resizing/reset.
- 1.1.127–1.1.136: Coalesced-coordinate validation, shortcut pulse duration, native context recovery, precise X/Y editing, noninteractive preview and overlap warnings.
- 1.1.137–1.1.146: Optional Forever ally/enemy targeting, LT/RT modifiers and sticky alternative; Cyberpunk hold/toggle scanner, adjustable movement zone and fire distance, pedal response.
- 1.1.147–1.1.156: Independent camera thumb while holding aim, scanner drag-to-look, scanner/fire arbitration, accessible pressed state, movement/radial travel, neutral edit output and grouped settings.
- 1.1.157–1.1.166: Camera handoff, invalid touch/pointer handling, safe inventory release, stale ID and lost-capture cleanup.
- 1.1.167–1.1.176: Neutralize input before native menu press, optional sprint and drag-look, movement curve/dead zone, steering dead zone/filter/initial response, optional auto-run/Interact visibility.
- 1.1.177–1.1.186: Mirrored WoW layout with canonical saved anchors, invalid stick-sample guard, secondary-control dimming, opt-in exit-layout switch, numeric sliders, interaction diagnostics, targeting labels, geometry guard, wheel visual scale, reporting selection.
- Each version was separately committed after a new failing check and a successful cumulative regression run. Tests were persisted in batches. Final persisted script and test suite: 226/226 checks in the simulated JavaScript harness, including 100 new versioned checks. Some checks are static source assertions. Earlier assertions were updated for intentional behavior changes or label ordering. A concurrent branch change was isolated by continuing from the last verified commit rather than overwriting it.
- Scope: gameplay preview only. Companion and legacy script unchanged. Actual iPhone Safari rendering, GeForce NOW transport, remote game action mapping, and long-session ergonomics remain unverified.
- Research: Blizzard Forever controller guide, Apple Game Controls HIG, NVIDIA GeForce NOW iOS input support, Microsoft Xbox Accessibility Guideline 107, W3C Pointer Events, MDN Gamepad/Touch Events, and CD Projekt Red accessibility guidance.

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
