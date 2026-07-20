# Scene tint probe — rack status → 3D appearance

**Date:** 2026-07-20
**Goal:** determine whether the app can drive a rack entity's visible appearance from a status value (ok/warn/alarm), and by what mechanism.

**Environment:** dev server at `http://localhost:9902` (already running, `bun run dev`), scene `Siemens_138.vpk`, We3D/Vlk WASM player in `iframe#we3d-frame`, bridge at `document.getElementById("we3d-frame").contentWindow.WE3D_CAPI`.

## 1. Bridge check

Confirmed up after scene load (~35–40s cold):

```js
typeof document.getElementById("we3d-frame").contentWindow.WE3D_CAPI.EntityGetChildren === "function"
// => true
```

`WE3D_CAPI` exposes: `EntityProperties`, `EntityTree`, `EntityChildren`, `EntitySetProperty`, `EntitySendMessage`, `EntitySetPropertyString`, `EntitySetPropertyObject`, `EntitySetPropertyNumber`, `EntityGetProperty`, `EntityGetTree`, `EntityGetChildren`, `EntityGetProperties`, `EntitySetEnabled`.

`WE3D_CAPI.MSG` keys: `Custom0`–`Custom7`, `Entity0`–`Entity7`.

Entity confirmed to exist in the live tree at:
`Siemens_138 > 3D > Floors > 3F-Exterior > 3F-DC-Room > Servers > Servers#16F1`
(class `Character`, `childCount: 0`), sibling of `Servers#2ED3`, `Servers#52A9`, `Servers#234D`, `Servers#4188`, `Servers#6A76`, `Servers#C9CE` under parent group `Servers` (also class `Character`, `childCount: 7`).

## 2. `EntityProperties("Servers#16F1")` — full dump (baseline, before any writes)

```json
[
  { "name": "name", "value": "Servers#16F1" },
  { "name": "position", "value": "Vec3(0,0,-6.1875)" },
  { "name": "local_position", "value": "Vec3(0,0,-6.1875)" },
  { "name": "scale", "value": "Vec3(1,1,1)" },
  { "name": "rotation", "value": "Vec4(0,0,0,1)" },
  { "name": "local_rotation", "value": "Vec4(0,0,0,1)" }
]
```

**Finding:** the entity's authored property set is transform-only (name/position/local_position/scale/rotation/local_rotation). There is **no** `style`, `look`, `zoom`, or `reset` property present out of the box — those names from the task brief are not part of this entity's schema as authored in this scene.

## 3. Testing `style`

```js
capi.EntitySetProperty("Servers#16F1", "style", "alarm");
capi.EntityGetProperty("Servers#16F1", "style"); // => "alarm"
```

Read-back succeeded, and a subsequent `EntityProperties` dump now *includes* a `style` entry:

```json
{ "name": "style", "value": "alarm" }
```

This is consistent with `EntitySetProperty` writing into a generic/free-form property bag on the entity (any key is accepted and persisted) rather than a distinct authored property the renderer consumes — nothing in the scene schema referenced `style` before we wrote it.

Also tried `"warn"`, `"ok"`, `"1"`, `"0"`, `"Vec4(1,0,0,1)"` — every value was accepted with no error and read back exactly as set.

**Visual check:** took zoomed screenshots (region covering the whole 3F data-center room, all visible rack banks and airflow-particle visualization) before the `style` writes and after each value, including the colour-string attempt (`Vec4(1,0,0,1)`). **No visible difference in any screenshot** — no tint, highlight, glow, or geometry change on any rack. The only motion between frames is the pre-existing, continuously animating airflow-particle simulation, unrelated to our calls.

One incidental observation investigated and ruled out as a red herring: right after the first `style` write, `EntityProperties` showed world `position` as `Vec3(0,20,-6.1875)` (vs. baseline `Vec3(0,0,-6.1875)`), while `local_position` stayed `Vec3(0,0,-6.1875)`. This looked like it might be an effect of `style`. Checked the parent `Servers` group and found *its* world `position` was also `Vec3(0,20,0)` with `local_position` `Vec3(0,0,0)` — i.e. the +20 Y offset is inherited from further up the hierarchy (the floor "exploded view" offset applied when the `3F` floor filter is active in the UI), not caused by setting `style`. Not evidence of a `style`-driven effect.

## 4. Testing the message path — `EntitySendMessage(MSG.CustomN, …)`

```js
for (N of 0..7) capi.EntitySendMessage(capi.MSG["Custom"+N], "Servers#16F1", "alarm", "");
```

Called for all `N = 0..7`, with a zoomed screenshot of the DC room taken after each call. **No visible change after any `CustomN`.** No console errors and no console log/warn output of any kind was emitted in response to any of the eight calls (checked with a broad pattern including `Custom|SendMessage|style|MSG|error|Error|warn` — only pre-existing startup font-registration logs matched, nothing correlated with the message sends). This is consistent with there being no authored `MessageReceivedStrEq`-style handler wired to this entity/message combination in the current scene build — or such a handler exists but doesn't log and doesn't drive anything visible either way.

## 5. Control test — `EntitySetEnabled`

```js
capi.EntitySetEnabled("Servers#16F1", 0);
```

The call did not throw, and re-querying via `EntityChildren("Servers")` confirmed the entity record's `enabled` flag genuinely flips `true → false → true` on disable/re-enable — so the bridge is correctly resolving the entity name and applying the call. **However, the 3D view showed no visible change** when `Servers#16F1` (or, tested separately, its parent group `Servers`) was disabled — the rack banks and airflow visuals in the room stayed exactly as rendered.

To rule out "the whole bridge/scene is inert" as an explanation, disabled a different, definitely-mesh-bearing entity one level up the tree: `EntitySetEnabled("3F-DC-Room", 0)`. This **did** visibly hide the entire room — all rack geometry and the airflow-particle visualization disappeared from the screenshot, leaving an empty shell — and re-enabling it restored the room exactly. This confirms:
- the CAPI bridge, entity-name resolution, and `EntitySetEnabled` rendering path all work correctly in this scene, and
- `Servers#16F1` and its parent `Servers` group specifically carry **no mesh/visual geometry of their own** — they are transform-only logical markers (0 children, no drawable resource exposed through the CAPI properties). The actual rack furniture and rendering the user sees in the DC room is baked into the room's own mesh (`3F-DC-Room`, class `Character`), not attached to the `Servers#*` entities.

Also checked `MarkerLayer` (`EntityChildren`/`EntityTree`) as a possible HUD/2D-marker path tied to the rack entities — it is currently empty (`children: []`), so there is no marker-overlay mechanism in play for these entities either.

## 6. Console errors

Checked throughout via `read_console_messages` with `onlyErrors: true` — **zero console errors or exceptions** at any point in the investigation. All logged output was normal engine startup/init logging (font registration, module init, canvas resize, etc.); nothing was emitted in response to any of the `EntitySetProperty`, `EntitySendMessage`, or `EntitySetEnabled` calls made during testing.

## Conclusion

The CAPI bridge is fully functional (confirmed via the `3F-DC-Room` control), and `EntitySetEnabled` genuinely toggles entity state — but neither `EntitySetProperty(..., "style", <status>)` nor `EntitySendMessage(MSG.CustomN, ..., <status>, "")` for any of `N = 0..7` produced any visible change on `Servers#16F1`, and even the definitive `EntitySetEnabled(false)` control produced no visible change on this specific entity (though it did correctly flip the entity's internal enabled flag). The root cause is that `Servers#16F1` (and its parent `Servers` group) is a transform-only logical marker with no attached mesh in the currently authored scene — visible rack geometry lives in the room's own baked mesh instead. There is currently no authored hook (property or message) that maps a rack status string to a visual change for this entity.

```
MECHANISM: none
```

## Follow-up: camera focus on rack markers

**Date:** 2026-07-20 (same-day follow-up)
**Goal:** the one remaining question from the probe above — since rack markers have a position but no mesh, can `cam_ob`'s `look` dtproperty still be pointed at one, i.e. does "click a rack in the list → camera flies to it" work?

**Setup:** same dev server (`http://localhost:9902`, already running), fresh tab, scene took ~65–70s to reach `WE3D_CAPI.EntityGetChildren` ready (loading overlay reported "~70 MB" this run, slightly above the ~62 MB estimate).

### 1. Bridge check

`EntityProperties("cam_ob")` confirmed:

```json
[
  { "name": "look", "value": "0" },
  { "name": "yaw", "value": "cam_ob_yaw" },
  { "name": "pitch", "value": "cam_ob_pitch" },
  { "name": "pos", "value": "cam_ob_pos" },
  { "name": "reset", "value": "cam_ob_default" }
]
```
(full property list also included position/scale/rotation/zoom fields). `look` started at the authored placeholder `"0"`, as expected.

### 2. Baseline screenshot

Camera showed the whole Siemens building exterior from a static default angle.

### 3. Known-good control — `look = "3F_POS_LOOK"`

`EntitySetProperty("cam_ob", "look", "3F_POS_LOOK")`, waited ~3–6s. **Camera visibly moved** — building rendered larger/closer and at a slightly different angle than baseline, confirming the floor-navigator mechanism works in this session and the test setup is valid.

### 4. The actual question — rack marker names in `look`

Reset (`look = "0"`), then `EntitySetProperty("cam_ob", "look", "Servers#16F1")`. At the screenshot level this looked nearly identical to the `3F_POS_LOOK` shot (same building-exterior framing, same apparent angle) — visually inconclusive by itself. Dug into the numbers behind the frame:

- `cam_ob_yaw`'s `position`/`rotation` properties turned out to be a red herring — identical across every target tested, not the thing that changes.
- The property that actually moves is `cam_ob_pos`'s world **position** (the camera dolly), and it shifts by *exactly* the coordinate delta between the two look-targets' own positions. Concretely:
  - `3F_POS_LOOK` own position: `Vec3(0,12,0)` → `cam_ob_pos` settled at `Vec3(-4.00065,34.202,87.6966)`
  - `Servers#16F1` own position: `Vec3(0,0,-6.1875)` → `cam_ob_pos` settled at `Vec3(-4.00065,46.202,93.8841)`
  - Delta in target Y/Z: `(-12,-6.1875)`; delta in resulting `cam_ob_pos` Y/Z: `(+12,+6.1875)` — an exact match (sign-flipped, i.e. the rig translates to preserve the same relative offset from the new target).
  - Rotation (`cam_ob_yaw`/`cam_ob_pitch`) stayed bit-for-bit identical across all three targets tested — the rig pans/translates rather than re-aiming, which is why the two initial screenshots looked so similar: `3F_POS_LOOK` and `Servers#16F1` are close together in world space (12 units Y, 6.2 units Z apart) relative to the ~90-unit camera distance, so the resulting pan was small but real.

### 5. Second, more distant rack — `Servers#C9CE`

`Servers#C9CE` own position: `Vec3(7.1875,0,-6.1875)` — 7.19 units away from `Servers#16F1` in X only. Reset, set `look = "Servers#C9CE"`, waited, screenshotted.

**This time the pan was visually obvious** — the building shifted noticeably right/left between the `Servers#16F1` and `Servers#C9CE` screenshots (e.g. the "ENTITIES" side panel content that was fully on-screen for one target got clipped off the right edge for the other). Numerically, `cam_ob_pos.x` moved from `-4.00065` (16F1) to `3.18685` (C9CE) — delta `7.1875`, exactly matching the target's X delta. This is a clean, reproducible confirmation that the rig tracks each marker's actual coordinates, not a single fixed spot.

### 6. Floor-exploded case — `FloorManager.floor = "3"`

Set `EntitySetProperty("FloorManager", "floor", "3")` first to explode the building and expose the 3F data-hall slice (rack rows with blue/teal lighting became visible in the cutaway). With the floor exploded, repeating the `Servers#16F1` → `Servers#C9CE` focus swap produced the **same kind of distinct, marker-specific pan** as in the non-exploded case — the data-hall slice visibly shifted left/right between the two screenshots, consistent with the same underlying mechanism. Focus behaves the same whether or not the floor is exploded; exploding just gives a more legible view to pan across.

### 7. Console errors

None. `read_console_messages` returned no matches for `error|Error|warn|fail` across the whole sequence.

### Conclusion

Writing a rack marker's **name** into `cam_ob.look` does move the camera, and it moves to a genuinely different, marker-specific position each time — verified both visually (screenshots pan left/right by an amount that scales with how far apart the two racks are) and numerically (`cam_ob_pos`'s world position shifts by exactly the coordinate delta between the two markers' own `position` values, for both X and Y/Z axes, in both the flat and floor-exploded views). This is the same `look`/spring-to-pivot mechanism the floor navigator already uses for its authored dummies (`3F_POS_LOOK`), just pointed at a different name — no special per-entity authoring is required for it to work, because the mechanism only needs the target's position, which rack markers do have even without a mesh.

Caveat: because the camera stays far from the room (fit-to-target distance doesn't seem to change per rack — only the pivot/dolly position does), focusing two adjacent racks produces a *subtle* pan rather than a dramatic zoom-in; the effect only reads clearly on-screen once you compare racks that are several units apart (as `Servers#16F1` vs `Servers#C9CE` were). A "click a rack → fly to it" feature should likely pair the `look` write with a tighter `zoom`/distance adjustment (or an explicit floor-explode) to make the destination unambiguous to the user, rather than relying on `look` alone.

```
CAMERA_FOCUS: works
```
