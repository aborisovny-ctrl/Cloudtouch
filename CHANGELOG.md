# Changelog

## 1.1.70 — WoW Retail profile
- Add WoW Retail as a seventh independently selectable profile with storage key cloud-touch-settings-v110-wowretail. Seed new Retail settings from a deep copy of the current Forever layout and selected control calibration; never share the storage key.
- Share the existing WoW touch routing, precision camera, movement/auto-run, Jump and Interact controls, native taps, guarded direct hold/right-click, and diagnostics. Keep the minimal toolbar without a UI/PLAY button.
- Include native Retail controller setup guidance: /console GamePadEnable 1; enable Interact Key and verify Jump and Interact With Target bindings. No addon required by the script.
- 113 simulated regression tests passed. Mouse transport implementation is byte-identical to v1.1.69. Actual Retail gameplay and inventory activation still require live verification; server-side bindings are not set automatically.


## 1.1.69 — Witcher 3 touch combat
- Reorganize the default Witcher layout with a larger movement stick, separated attack/dodge/interact buttons, left-thumb Sign modifier, and always-available sword and consumable controls. Keep saved custom positions and standard Xbox bindings.
- Witcher-specific camera: 4 CSS px swipe threshold, velocity-shaped response, horizontal assistance, 0.75 vertical scale, target 32 ms stop delay. Movement travel radius defaults to 0.48 of stick diameter instead of 0.34.
- Allow right-side combat button drag to control camera while held. Defer camera ownership until actual movement so holding an action does not prevent an independent camera finger. Isolate Witcher overlay button and camera gestures with mixed-touch safeguards and neutral release on cancellation.
- Keep standard manual sprint, attacks, Sign trigger and quick-access menu; no automated combat or assumption about Quick Casting settings. Show controller button prompts and expose the existing menu-navigation mode.
- 107 simulated regression tests passed, including default layout spacing at 956×330, 956×440 and 500×300, movement range, camera behavior, held combat actions and other profile regressions. WoW mouse transport remains byte-identical. Live Witcher gameplay and Safari rendering not verified.

## 1.1.68 — Simplified WoW toolbar
- Remove UI/PLAY control; regular gameplay retains direct long-press inventory activation. Restore pre-1.1.67 Cloud Touch toolbar presentation while retaining improved foreground recovery. Clarify native Safari Hide Toolbar command cannot be reliably invoked by page script.
- 100 simulated regression tests passed. Mouse transport unchanged.


## 1.1.67 — Foreground recovery and compact toolbar
- Start a bounded seven-check foreground recovery burst after visibility return, focus, pageshow, orientation change or detection of a native Back to Game prompt. Deduplicate bursts, stop them when hidden, retain the 500 ms periodic monitor.
- Reduce the observed native prompt stability delay from 750 ms to 200 ms and post-return playing-surface stability delay from 500 ms to 250 ms. Revalidate the uniquely matching visible native prompt before one automatic click. Preserve the 3 s attempt cooldown and manual fallback; do not reload or relaunch.
- Reevaluate screen wake-lock availability on return. iOS may suspend Safari regardless of wake lock; no hidden-page spoofing or artificial background keepalive.
- Collapse the toolbar by default when connecting gameplay controls, resuming a suspended session, returning to WoW PLAY, switching profiles, or exiting settings/editing. Leave an expand arrow accessible while playing. Entering WoW UI opens the toolbar for access to PLAY; user can manually collapse it. Recovery and editing retain necessary access.
- Mouse transport code is byte-for-byte unchanged from v1.1.66, including the verified inventory activation mechanism. No changes to gamepad mappings or saved layout/calibration.
- 100 simulated regression tests passed. Real Safari foreground recovery and toolbar rendering remain to be verified.

## 1.1.66 — Pure WoW right-click
- Buffer eligible native left-button down; replace matched stationary hold with right-button down/up rather than appending a right-click to native left-click. Restore buffered left down for drag and preserve short taps.
- User confirmed inventory activation worked. 97 simulated tests passed; dragging and skinning not independently confirmed by user.


## 1.1.65 — Timed WoW right-click (experimental)
- v1.1.64 sent six right-click pairs accepted by the local WebRTC API, but the user reported no item activation. Both events in each pair were sent immediately with identical copied timestamps.
- Send the right-button release after a target 100 ms pulse; derive distinct capture/send timestamps from the verified native release clock and measured elapsed time. On cancellation, release any outstanding right button immediately and clear the timer. Log actual local pulse duration and release reason. The session clock estimate and server recognition are not verified.
- After a stationary WoW gesture lasts 350 ms, tolerate up to 12 CSS px drift before camera ownership; ordinary early swipes retain their existing thresholds. Preserve native left-click, dragging, Interact binding, saved positions and other profiles.
- 95 simulated regression tests passed. This is a controlled timing experiment, not a verified inventory fix. Live server delivery and item activation still require testing.


## 1.1.64 — Direct WoW stationary hold right-click (experimental)
- Live v1.1.63 capture matched 767 single-wrapped absolute mouse positions, 58 left downs, 58 left ups, and 133 controller states. No right-button frames were observed. Both Interact X press/release pairs reached the outgoing controller transport.
- For an eligible trusted, single-finger WoW stationary hold (650–5000 ms, maximum 12 CSS px travel), observe the matching native position and left down/up on the same discovered local, reliable, ordered channel. Only after a normal touch release and successful native left up within 300 ms, send one right down/up pair using the verified left-release frame as a template. Keep the native left click and timestamps; do not guess channel IDs, cursor positions or the session clock.
- Cancel on drags, multitouch, camera claims, reset, overlay button use, ineligible game state, unmatched position, different channel or stale release. No new controls or settings. Native dragging and other profiles remain unchanged by design.
- Log direct-hold-ready and direct-right-click locally, including whether each send was accepted. No raw packet bytes exported. Native left-click still occurs; this is not a pure right-click replacement. Immediate right down/up and matching native timestamps require live verification. 92 simulated regression tests passed; no real Safari or remote gameplay test yet.


## 1.1.63 — Mouse protocol verification
- Check exact mouse-button, absolute-position and partially reliable gamepad frames against the public OpenNOW Web inputProtocol.ts at revision 09b61b6b88ba53f73a090c74f9c294374e0e467a. Treat the 36-byte single-wrapped absolute position as an unconfirmed candidate.
- Record matched event types, mouse button numbers, rounded normalized positions, coordinate extents, X-button state transitions, and unmatched counts in mouseTransport.inputVerification. Bound retained events to 1600. Do not retain raw packets or decode keyboard/text or incoming traffic.
- No packet injection or protocol rewriting. Existing native UI dragging, controls, saved layouts and Cyberpunk profiles unchanged.
- 88 simulated regression tests passed. Real Safari verification is still required before constructing a right-click message; size agreement alone does not establish compatibility or remote acceptance.


## 1.1.62 — Experimental mouse transport diagnostics
- Add a passive top-page WebRTC observer at document-start. Discover locally created, remotely announced and send-observed data channels; collect allowlisted channel labels, reliability properties and lifecycle state. Record outgoing message type/size counts and 250 ms time windows during diagnostic recordings, with bounded storage.
- Preserve original send arguments, native return values and exceptions. No extra packets, payload inspection, protocol decoding, input injection, SDP, ICE addresses, tokens, incoming messages or text contents. Unknown channel labels are redacted.
- Add timestamped WoW virtual controller button transitions to the existing touch-routing log for comparison against outgoing WebRTC activity.
- Existing native touch behavior, UI dragging, Interact binding, saved layouts and Cyberpunk profiles remain unchanged.
- 85 simulated regression tests passed. Live Safari must be refreshed with this version installed before starting a stream. A channel may be inaccessible in a worker, isolated execution world or another realm. A successful local send is not proof of remote input delivery. Inventory right-click is not yet implemented.


## 1.1.57 — WoW interface passthrough and simplified settings
- Add WoW UI/PLAY toolbar switch. UI mode releases virtual controls, hides the gameplay overlay, pauses camera swipes, bypasses the experimental synthetic right-click gesture and passes new native game-surface touches and mouse events through to the streaming client. PLAY restores the existing gameplay controls.
- Record UI mode transitions and native input routing in diagnostic reports. No promise of remote right-click support: GeForce NOW and Safari still determine which native gestures reach the game.
- Hide WoW tuning sliders, compatibility controls, reset/preset actions and advanced settings, matching the simplified Cyberpunk interface. Preserve existing saved calibration, button positions, session recovery and controller reporting. Keep game selection, overlay position editing, diagnostics and JSON export. Entering overlay layout edit exits UI mode.
- 78 simulated regression tests passed; actual iPhone inventory use, right-click and interface panel dragging still need testing.


## 1.1.56 — Streamlined Cyberpunk controls
- Remove the D/R selector and its runtime state. Keep a single pedal: RT upward, LT downward for brake/reverse, both neutral on release.
- One-time driving refinement: accelerator exponent 1.45; brake exponent 0.8, 75% travel to full pressure, 4% brake dead zone, independent wheel opacity 35%. Preserve existing steering calibration, control sizes, layouts, on-foot settings, and reporting mode.
- Touching near the pedal center (within 20% of its half-travel) starts from a floating neutral origin; outside that zone direct pressure remains available. Show active pressure percentage and fill.
- Record steering event-age, arrival-gap and timestamp-gap histograms; classify clock anomalies, count touch/pointer samples and coalesced samples, use latest matching touch and newer coalesced pointer samples when available. Timing remains a browser-clock estimate, not proof of physical latency; no prediction or extra smoothing.
- Remove Cyberpunk tuning presets and advanced settings UI; retain profile selection, layout editing, diagnostics/recording/export and gameplay controls. Other profiles retain their existing settings. Simplify Cyberpunk recording badge.
- 74 simulated regression tests passed. No real iPhone validation or actual remote latency measurement. No automatic side-margin relocation because the recorded stream bounds do not identify those internal black bars reliably.

## 1.1.55 — Braking refinement and experimental direction selector
- Add separate brake response, travel and dead-zone controls and pressure indicator. Introduce a D/R input selector, subsequently removed in 1.1.56.


## 1.1.54 — Larger wheel, single pedal and sprint boundary
- Driving always uses the combined gas/brake/reverse slider; remove the separate-pedal controls and settings, while retaining previous saved positions as inert data. The combined pedal has independent height and width controls, a larger default size, and collision-aware horizontal placement without rewriting its saved anchor.
- Enlarge the wheel from a 31% to a 40% HUD-height cap in normal driving, with a lower cap when optional controls are shown. The steering curve, reference travel, calibration and axis release behavior are unchanged. Existing driving profiles enlarge once; subsequent manual adjustments persist.
- On foot, crossing the movement joystick's visible outer circle forward or diagonally sends one 150 ms LS pulse. Re-entering within 88% of the radius re-arms the gesture. Sideways and backward motion, driving and interaction mode do not trigger it. Manual Sprint remains available. Diagnostic reports count boundary activations.
- Validation: 67 simulated regression cases passed. Live iPhone testing is pending; arbitrary custom layouts may still need manual repositioning.

## 1.1.53 — Game steering calibration
- Reversible one-time steering-only calibration for reduced in-game dead zone and higher game steering sensitivity. Add steering test start/end markers.

## 1.1.52 — Combined pedal
- Introduce a center-neutral analog slider for gas and brake/reverse, initially optional, with independent steering and immediate neutral on release.


## 1.1.51 — Gameplay refinement
- Driving: retain the anchored wheel, symmetric steering and existing saved positions; add an adjustable outer-turn boost, long-travel Responsive preset, wheel opacity, independent graphic scale and adjustable visual self-centering. The axis always returns to neutral on release; the visual animation never delays the signal.
- Optional analog gas and brake: touch within a pedal and slide vertically to vary trigger pressure. The upper edge is full pressure; lower edge is zero. Release/cancel/reset returns the trigger to zero. Digital full-pressure pedals remain the default. Pedal drag-to-look is suspended while analog mode is enabled.
- Cyberpunk on foot: independent hip-fire multiplier (0.85 default), hip-fire stop delay (25 ms default), optional horizontal-drift suppression, and manual sprint priority. Existing aimed multiplier and double-tap fire are retained in gameplay mode.
- Context toolbar: cycle Gameplay → Interaction → Weapon → Gameplay. Interaction mode disables double-tap shooting; Weapon mode shows Y only, hold and drag to select with the right stick, release to finish. Menu toolbar cycles Dialogue → Inventory → Gameplay. These are manual layout changes, not automatic game-state detection.
- Optional hold-Exit shortcut switches to on-foot after a 700 ms release; disabled by default because vehicle state is not observable.
- Optional secondary-control dimming/fading and independent wheel graphic sizing reduce HUD obstruction without changing the user's saved anchors. Existing drag-to-edit remains available.
- Diagnostics: separate steering handler time, compatible event timestamp age, first local poll delay, overwritten-before-poll updates, direction reversals, pedal pressure, and new steering/pedal issue markers. Existing video counters, touch ownership counters and session event logs remain. Safari cached-page restoration clears held inputs before resuming.
- Validation: 61 regression cases passed in a simulated JavaScript environment; live Safari/GeForce NOW compatibility, radial selection behavior and remote response latency are not yet verified.

## 1.1.50 — Responsive wheel
- Continuous initial-response assist (0.10 default) increases smaller steering signals without shortening full-lock travel.

## 1.1.49 — Steering wheel
- Animated anchored wheel, symmetric horizontal travel, immediate countersteering and neutral release.


## 1.1.48 — Apply the Layout Studio draft
- Use the approved coordinates for both Cyberpunk profiles, preserving all unlisted controls and settings. Driving uses the exported size choices; steering travel, gamepad mappings and gestures are unchanged.
- Streamline the Cyberpunk styling, with consistent outlines and prompt labels and a subtle distinction for the pedals. Where needed on narrow screens, slightly reduce Pause or reverse-camera size instead of moving their anchors.

## 1.1.47 — Larger visible driving stick
- Cyberpunk driving gets a larger visible floating stick with its own visual-size slider. Normalized steering travel, on-foot stick, pedal sizes, and button positions remain unchanged. The visual increase is capped on narrow displays to leave room for other buttons.

## 1.1.46 — More steering travel and a clear bottom-right row
- Balanced raises full-lock thumb travel from 1.25 to 1.50 base stick diameters without enlarging the stick or the floating start region. Original exact Balanced settings migrate; Precision, Quick, and custom tuning remain.
- Sprint and Crouch sit along the bottom right. Separate the driving camera from Pause, and the on-foot vehicle call from View. Gas/brake sizes and all bindings remain unchanged.

## 1.1.45 — Pedal placement and right-thumb Sprint/Crouch
- Only driving gas and brake are enlarged; restore the normal visual stick size while keeping the wider floating steering start zone and Balanced tuning. The default pedals sit lower and farther apart.
- On-foot Sprint and Crouch are visible on the right at their original sizes, with unchanged Xbox bindings and an independent automatic sprint gesture. Other controls retain their positions and sizing.

## 1.1.44 — Remove unused capture and Action button experiments
- Removed gameplay video recording, preview, and video ZIP export. Live analysis still records opt-in controller and stream statistics to JSON.
- Removed the iPhone Action button / Reduce Motion bridge, related settings, and diagnostic counters. No changes to double-tap shooting, Balanced steering, pedal sizes, saved layouts, or other game profiles.

## 1.1.43 — Finer Balanced steering and larger driving controls
- Balanced gains longer horizontal travel and a softer response while keeping a narrower center dead zone. On-screen edge starts no longer turn hard from very short swipes. Older exact Balanced values migrate; other tuning is retained.
- Expanded floating steering start area from 43% to 48% of the stream. Larger driving stick and gas/brake have separate size sliders. Existing HUD positions, control bindings, on-foot controls and recording are unchanged.

## 1.1.42 — Smaller clips for mobile sharing
- Gameplay clips now stop after six seconds or sooner at the byte target. Video exports are capped at 2.5 MB. Safari may not honor the lower requested encoding rate.
- Save video ZIP wraps the same small clip for attachment as a document if direct video upload is unavailable. JSON remains a separate download. Controls are unchanged.

## 1.1.41 — Optional gameplay video with synchronized diagnostics
- Start gameplay clip records the active game video, where Safari exposes a readable source, and starts the local input log if needed. It does not record audio, overlays, browser chrome or the device screen.
- Captures up to 30 seconds; supports local preview and video export with the corresponding JSON and clip time offsets. No uploads or game control changes. Live iPhone compatibility still needs verification.

## 1.1.40 — Floating Cyberpunk movement and gentler driving
- The movement/steering stick follows the initial thumb touch in both Cyberpunk layouts, including touches starting on the stick. The driving layout also accepts touches on the left play area.
- Precision steering increases travel from 1.30 to 1.60 stick diameters and uses a softer steering curve. Only the old default pairing migrates; custom tuning and the other presets are preserved.
- Double-tap fire, pedals, layout positions and other profiles are unchanged. iPhone gameplay validation is pending.

## 1.1.39 — Cyberpunk double-tap fire tuning
- Recognize a slightly shaky initial tap without delaying the camera or adding any controls. Larger or longer swipes, including an out-and-back swipe, do not arm fire.
- A quick second tap keeps virtual RT visible to the stream for at least 110 ms. Holding the second tap continues to fire and aim; cancellation still releases immediately.
- All six profile layouts, saved timing preferences, and the Action button integration are unchanged. iPhone gameplay validation is pending.

## 1.1.38 — Integrated deferred Action button bridge
- Restore the opt-in Reduce Motion bridge inside the single userscript, but initialize its settings and listener only after normal HUD and recovery startup, in an isolated guarded callback. Do not change orientation or focus logic. No separate probe is needed.
- Off by default; 250 ms shot, toggle burst capped at 3 seconds, or ADS toggle for on-foot Cyberpunk only. Count preference signals even when disabled; expose local bridge status and last result. Existing reset and touch-fire ownership remain.
- 33 simulated tests passed including listener failure, initial-state suppression and inactive profile protection. Actual rotation, HUD mounting and shortcut delivery need device validation; the v1.1.36 failure cause is not established.

## 1.1.37 — Recovery rollback
- Restore v1.1.35 gameplay source and tests exactly, apart from version metadata, after a report of landscape rotation and missing controls on v1.1.36. Remove the experimental Action button bridge temporarily; retain Cyberpunk precision tuning and saved settings. No root cause established; 26 simulated tests passed, device verification pending.

## 1.1.36 — Experimental iPhone Action button bridge
- Optional Reduce Motion media-query change listener for on-foot Cyberpunk only. Off by default; settings offer 250 ms RT shot, toggle RT burst capped at 3 seconds, and toggle LT/ADS. No startup trigger or true hardware release events.
- Preserve movement and camera during accepted signal; ignore duplicate setting states, suspended/hidden/settings/menu/lab sessions, and physical fire while scan or touch fire owns RT. Reset/blur/pagehide clear physical fire; timer and polling deadline bound duration. Existing double tap fire remains.
- Add diagnostic counters for observed, accepted and ignored signals. Any actual Reduce Motion change can trigger an enabled action, not just the Action button. Safari delivery and shortcut focus behavior require device validation. 31 simulated regression tests passed.

## 1.1.35 — Cyberpunk precision driving and combat
- Based on a 751.6-second user recording: driving steering at full lock in 1845/3494 samples; on-foot camera saturation in 548/3423 changes; no missed locally polled fire presses.
- Migrate previous default driving travel 0.65 to 1.30 joystick diameters and exponent 1.65 to 2.15, extend slider to 1.8, preserve non-default values and saved positions. Full lock remains available subject to screen edges.
- Replace low-speed square-root camera boost with bounded tanh and gradual fast-turn boost. ADS default multiplier 0.45; hip-fire drag scale 0.72; aimed/firing threshold 2 px and smaller jitter cutoff. Stop delay default 30 ms. Allow drag from Aim toggle. Double-tap fire default 320 ms/100 px, no new controls.
- Add aim/fire camera saturation and fire-gesture counters to local reports. 26 simulated tests passed; on-device validation required. WoW behavior and other profiles unchanged.

## 1.1.34 — experimental WoW long-press right mouse
- Replace double-tap Interact with a stationary 500 ms hold, triggering on release. Short taps and double taps remain native; manual Interact remains available. Swipes, cancelled touches and overlay controls are excluded.
- Try a synthetic right mouse down/up sequence separated by 90 ms, with contextmenu on release. Observe native right events during a hold and avoid duplicate synthetic presses when native right down/up was seen. Release on reset or new touch. Log the actual local events, not remote success.
- 23 simulated regression tests passed; Safari/GeForce NOW may reject untrusted events. No hand mode, zones or new buttons.

## 1.1.33 — WoW double-tap Interact
- User confirmed manual Interact works in inventory. Replace failed synthetic mouse action with a single 120 ms pulse on the existing configurable Interact binding (default X), not a hardcoded RB. Native first tap and camera arbitration stay unchanged. No hand mode or new buttons.
- Reject busy or unsafe targets without consuming second tap. Cancel pending pulse on reset and transfer ownership to a manual matching button press. Log actual binding and pulse duration.
- 23 simulated regression tests passed. Manual device validation of the double-tap mapping still required.

## 1.1.32 — mode-free WoW inventory
- Remove the dedicated native/hand-mode switch and state across profiles. WoW normal single taps and camera swipes remain available; a nearby short second tap emits one experimental synthetic right-mouse sequence only if not claimed by camera, other controls or multitouch.
- Disable legacy strict WoW camera ownership (which blocked native taps), without changing Cyberpunk strict isolation. Keep legacy diagnostic mode field as false for compatibility. Fix exported filename to use the actual report version.
- Synthetic events are untrusted and actual remote activation remains unverified. No static protection zones or RB fallback. 21 simulated regression tests passed; on-device validation required.

## 1.1.31 — experimental WoW mouse inventory action
- Replace hand-mode double-tap RB pulse with a synthetic right-button pointer and mouse down/up sequence plus contextmenu on the hit-tested noninteractive stream target. Preserve native first tap, existing double-tap recognition, all other profiles and layout settings.
- Exempt only the exact generated events from Cloud Touch compatibility guards; reject missing, detached or interactive targets. Diagnostics log dispatch result and event types, never claim remote item activation.
- 20 simulated regression tests passed. JavaScript events remain untrusted; actual GeForce NOW forwarding and item use require device testing. No automatic RB fallback.

## 1.1.30 — personal live analysis candidate
- Add opt-in on-device rolling analysis of controller polling, missed releases, axis delay, video drops and camera saturation. A non-interactive recording indicator shows recent statistics; detailed evidence and proposed tests appear in settings and exported JSON.
- Exclude background, suspension, settings, reset and mismatched profile/mode windows. Thresholds are heuristic; never change settings automatically or infer remote game success.
- Remove unrelated project scaffolding and keep diagnostics private. 18 simulated regression cases passed; actual Safari and CI results still require verification.

## 1.1.29 — development candidate
- Fix Fresh controller reporting to copy the guarded gamepad values rather than raw axes/buttons, keeping the connected virtual pad neutral during session suspension.
- Add suspension and resume-neutrality regression cases for Snapshot, Live and Fresh modes, plus native WoW double-tap cancellation, long-hold, reset and suspension tests.
- All six game profiles, storage keys, touch mappings and existing WoW RB pulse behavior are unchanged.
- All 15 regression cases passed in a simulated JavaScript harness; Node CI and on-device Safari/GFN gameplay remain to be verified. Actual inventory item use is not confirmed.

## Repository setup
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
