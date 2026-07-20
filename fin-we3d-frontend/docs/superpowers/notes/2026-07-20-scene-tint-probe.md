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
