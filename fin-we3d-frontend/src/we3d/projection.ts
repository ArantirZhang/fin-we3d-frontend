// World → screen projection against the engine's camera snapshot.
//
// Attributed copy of `projectPoint` from Vlk's web marker library
// (Vlk/tools/webview-template/src/we3d-markers-math.ts), which mirrors
// `MarkerLayer_ProjectPoint` (Vlk/sources/Vlk/src/VlkEntity_MarkerLayer.cpp):
// row-vector transform of the homogeneous point (x,y,z,1) against `viewProj`
// (`view * proj`, 16 floats — the shape `we3dCameraViewProj()` returns),
// perspective divide, and the engine's y-flip (NDC +1 = viewport top). The
// `w <= 1e-5` guard rejects points behind the camera; no other validation —
// malformed inputs produce NaNs, same as the equivalent C++ read would.

export function projectPoint(
  viewProj: number[],
  viewport: number[],
  x: number,
  y: number,
  z: number,
): { x: number; y: number; depth: number } | null {
  const m = viewProj;

  const outX = x * m[0]! + y * m[4]! + z * m[8]! + m[12]!;
  const outY = x * m[1]! + y * m[5]! + z * m[9]! + m[13]!;
  const outW = x * m[3]! + y * m[7]! + z * m[11]! + m[15]!;

  if (outW <= 1e-5) return null; // behind the camera

  const ndcX = outX / outW;
  const ndcY = outY / outW;

  const vx = viewport[0]!;
  const vy = viewport[1]!;
  const vw = viewport[2]!;
  const vh = viewport[3]!;

  const screenX = vx + (ndcX * 0.5 + 0.5) * vw;
  // y-flip: NDC +1 -> viewport top (matches ni::VecToViewport/ni::VecProject).
  const screenY = vy + (1 - (ndcY * 0.5 + 0.5)) * vh;

  return { x: screenX, y: screenY, depth: outW };
}
