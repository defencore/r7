import { Vector3, type Camera } from 'three'

// Clockwise from north (-Z). At either pole the view has no horizontal
// component, so use the screen's right axis to retain the camera orientation.
// This also gives the same result after seeking directly to a vertical frame.
export function viewHeading(camera: Camera) {
  const forward = camera.getWorldDirection(new Vector3())
  let radians = Math.atan2(forward.x, -forward.z)
  if (Math.hypot(forward.x, forward.z) < 1e-5) {
    const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0)
    radians = Math.atan2(right.z, right.x)
  }
  return ((radians * 180) / Math.PI + 360) % 360
}
