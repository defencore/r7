import * as THREE from 'three'
import type { Rocket } from '../types'

const ink = '#142031'
const white = '#fffcf5'

// Draw the roll pattern and call sign once, so all the markings wrap cleanly
// around the airframe without extra coplanar meshes or external textures.
export function bodyPaint(model: Rocket) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 2048
  const ctx = canvas.getContext('2d')!
  const w = canvas.width,
    h = canvas.height
  const band = (y: number, height: number, color: string) => {
    ctx.fillStyle = color
    ctx.fillRect(0, h * y, w, h * height)
  }
  const accent = model.color
  band(0, 1, white)
  band(0, 0.013, ink)
  band(0.025, 0.008, accent)
  band(0.085, 0.035, ink)
  const columns = 10
  for (let row = 0; row < 2; row++) {
    for (let i = row; i < columns; i += 2) {
      ctx.fillRect((w * i) / columns, h * (0.12 + row * 0.029), w / columns + 0.5, h * 0.029)
    }
  }
  band(0.178, 0.006, ink)
  band(0.615, 0.003, '#a0a3a9')
  band(0.643, 0.019, ink)
  band(0.677, 0.052, accent)
  band(0.729, 0.011, ink)
  band(0.93, 0.07, ink)
  band(0.946, 0.009, '#63707b')
  band(0.98, 0.01, '#63707b')

  // Front and back both carry a large vertical R7 mark. With a tiny bitmap
  // footprint at flight zoom, use simple solid silhouettes.
  for (const center of [0, w / 2, w]) {
    ctx.save()
    ctx.translate(center, h * 0.452)
    ctx.rotate(-Math.PI / 2)
    ctx.scale((h * 0.125) / 148, (w * 0.255) / 86)
    ctx.translate(-74, -43)
    ctx.fillStyle = ink
    const monogram = new Path2D(
      'M0 86L15 0H61Q87 0 81 27Q78 46 58 51L74 86H47L34 56H30L25 86Z' +
        'M35 19L32 38H45Q56 38 58 27Q59 19 49 19Z' +
        'M88 0H154L151 18L103 86H76L123 20H85Z',
    )
    ctx.fill(monogram, 'evenodd')
    ctx.fillStyle = accent
    ctx.fillRect(91, 28, 19, 6)
    ctx.restore()
    ctx.fillStyle = ink
    ctx.textAlign = 'center'
    ctx.font = 'bold 21px Arial, sans-serif'
    ctx.fillText(model.name.toUpperCase().slice(0, 20), center, h * 0.56, w * 0.25)
    ctx.fillRect(center - w * 0.11, h * 0.568, w * 0.22, 4)
  }
  // Maintenance markings along the sides.
  for (const x of [w / 4, (3 * w) / 4]) {
    ctx.fillStyle = ink
    ctx.fillRect(x - 10, h * 0.23, 20, h * 0.34)
    ctx.fillStyle = accent
    ctx.fillRect(x - 2, h * 0.23, 4, h * 0.34)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.anisotropy = 4
  return texture
}
