import type { Rocket } from '../types'

type Context = CanvasRenderingContext2D
// A lightweight profile for the model picker.
export function profile(c: Context, rocket: Rocket, height: number) {
  const { length, color } = rocket
  const width = 0.108 * length
  const tip = rocket.noseLength
  const r = width * 0.5
  c.save()
  c.scale(height / length, height / length)
  c.translate(0, -length)
  c.fillStyle = '#31394a'
  c.fillRect(-r * 0.78, length - width * 0.05, width * 0.78, width * 0.29)
  for (const f of rocket.fins) {
    for (const sign of [-1, 1]) {
      c.beginPath()
      for (const [a, b] of f.points) c.lineTo(sign * (r + b * 1.2), f.offset + a)
      c.closePath()
      c.fillStyle = color
      c.fill()
      c.lineWidth = width * 0.04
      c.strokeStyle = '#0002'
      c.stroke()
    }
  }
  c.beginPath()
  c.moveTo(-r, tip)
  c.quadraticCurveTo(-r * 0.9, tip * 0.46, 0, 0)
  c.quadraticCurveTo(r * 0.9, tip * 0.46, r, tip)
  c.lineTo(r, length)
  c.lineTo(-r, length)
  c.closePath()
  c.clip()
  c.fillStyle = '#fcfdff'
  c.fillRect(-r, 0, width, length)
  c.fillStyle = color
  c.fillRect(-r, 0, width, tip)
  c.fillRect(-r, 0.74 * length, width, 0.04 * length)
  c.fillStyle = '#1f2a3c'
  c.fillRect(-r, tip, width, 0.031 * length)
  c.fillRect(-r, 0.78 * length, width, 0.075 * length)
  c.fillRect(-r, 0.95 * length, width, 0.06 * length)
  for (let i = 0; i < 6; i++)
    c.fillRect((i / 6 - 0.5) * width, (0.69 + 0.02 * (i % 2)) * length, width / 6, 0.02 * length)
  const shade = c.createLinearGradient(-r, 0, r, 0)
  shade.addColorStop(0, '#0c193a88')
  shade.addColorStop(0.5, '#0c193a18')
  shade.addColorStop(0.77, '#ffffff48')
  shade.addColorStop(1, '#0c193a20')
  c.fillStyle = shade
  c.fillRect(-r, 0, width, length)
  c.restore()
}
