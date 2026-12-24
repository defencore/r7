import { useId } from 'react'
import { rocketPose } from '../scene/orientation'
import type { Frame, Vec } from '../types'

// A fixed observer south of the field, slightly east and above the horizon.
// In the projected basis +Y is down the screen and +Z is toward the observer.
const degree = Math.PI / 180
const yaw = 27 * degree
const tilt = 21 * degree
const radius = 55
function project(v: Vec) {
  const depth = v.x * Math.sin(yaw) + v.z * Math.cos(yaw)
  return {
    x: v.x * Math.cos(yaw) - v.z * Math.sin(yaw),
    y: depth * Math.sin(tilt) - v.y * Math.cos(tilt),
    z: depth * Math.cos(tilt) + v.y * Math.sin(tilt),
  }
}

const north = project({ x: 0, y: 0, z: -1 })
const east = project({ x: 1, y: 0, z: 0 })
const horizon = radius * Math.sin(tilt)
const meridians = [north, east].map((normal, i) => (
  <ellipse
    key={i}
    rx={radius * Math.abs(normal.z)}
    ry={radius}
    transform={`rotate(${Math.atan2(normal.y, normal.x) / degree})`}
  />
))

// Project a small convex hull, keeping only faces toward the observer.
// A marked fin makes roll visible even when the vehicle points straight up.
function vehicle({ x, y, z }: ReturnType<typeof rocketPose>) {
  const axis = project(y)
  const sides = Array.from({ length: 8 }, (_, i) => {
    const angle = (i * Math.PI) / 4
    return project(x.clone().multiplyScalar(Math.cos(angle)).addScaledVector(z, Math.sin(angle)))
  })
  function point(along: number, side: Vec, r: number) {
    return `${axis.x * along + side.x * r},${axis.y * along + side.y * r}`
  }
  const fins = sides
    .filter((_, i) => i % 2 === 0)
    .map((side, i) => {
      const color = i === 0 ? '#ff9957' : side.z > 0 ? '#c2d3e4' : '#f0f6ff'
      // The thin edge remains visible along the rocket axis or fin plane.
      const edge = Math.abs(sides[(i * 2 + 2) % sides.length].z)
      const points = [
        point(-18, side, 5),
        point(-32, side, 15),
        point(-41, side, 15),
        point(-37, side, 5),
      ]
      return (
        <polygon
          key={i}
          points={points.join(' ')}
          fill={color}
          stroke={edge < 0.18 ? color : '#60748c'}
          strokeWidth={Math.max(0.65, 1.7 - 5 * edge)}
        />
      )
    })
  const facets = sides.map((side, i) => {
    const next = sides[(i + 1) % sides.length]
    const depth = (side.z + next.z) / 2
    const light = depth * 0.55 - (side.x + next.x) * 0.33 - (side.y + next.y) * 0.25
    const shade = `hsl(211 47% ${Math.min(100, 85 + 19 * light)}%)`
    function strip(base: number, top: number, color: string) {
      const points = [
        point(base, side, 6),
        point(base, next, 6),
        point(top, next, 6),
        point(top, side, 6),
      ]
      return <polygon points={points.join(' ')} fill={color} stroke={color} />
    }
    return (
      <g key={i}>
        {depth > 0 && (
          <>
            {strip(-39, 20, shade)}
            {strip(20, 24, `hsl(22 98% ${54 + 13 * light}%)`)}
          </>
        )}
        {depth + axis.z * (6 / 23) * Math.cos(Math.PI / 8) ** 2 > 0 && (
          <polygon
            points={[point(24, side, 6), point(24, next, 6), point(47, side, 0)].join(' ')}
            fill={shade}
            stroke={shade}
          />
        )}
      </g>
    )
  })
  // Increase the scale smoothly near end-on views to keep the fins legible.
  return (
    <g strokeLinejoin="round" strokeWidth=".45" transform={`scale(${1 + 0.8 * axis.z ** 8})`}>
      {fins.filter((_, i) => sides[i * 2].z <= 0)}
      {facets}
      {fins.filter((_, i) => sides[i * 2].z > 0)}
      {axis.z < 0 && (
        <polygon
          points={sides.map((side) => point(-39, side, 6)).join(' ')}
          fill="#2e4056"
          stroke="#b4c4d5"
          strokeWidth="1.2"
        />
      )}
    </g>
  )
}

export function AttitudeGlobe({ frame, azimuth }: { frame: Frame; azimuth: number }) {
  const id = useId()
  const pose = rocketPose(frame, azimuth)
  const { x, y, z } = pose.y
  const pitch = Math.round(Math.atan2(y, Math.hypot(x, z)) / degree)
  const heading = Math.hypot(x, z) > 1e-6 ? Math.atan2(x, -z) / degree : azimuth
  const bearing = Math.round(heading + 360) % 360
  const roll = Math.round((((frame.bank % 360) + 540) % 360) - 180)
  return (
    <svg
      viewBox="-58 -58 116 116"
      className="attitudeGlobe"
      role="img"
      aria-label={`Rocket attitude, pitch ${pitch}°, heading ${bearing}°, roll ${roll}°`}
    >
      <defs>
        <radialGradient id={id} cx="36%" cy="24%" r="78%">
          <stop stopColor="#244261" stopOpacity=".56" />
          <stop offset="1" stopColor="#081827" stopOpacity=".83" />
        </radialGradient>
      </defs>
      <circle r={radius} fill={`url(#${id})`} stroke="#cfdfef" strokeOpacity=".65" strokeWidth="1.2" />
      <g fill="none" stroke="#d0e0ec" strokeWidth=".85">
        <g opacity=".19">{meridians}</g>
        <ellipse rx={radius} ry={horizon} fill="#bcd6e9" fillOpacity=".08" opacity=".53" />
        <path d={`M-${radius} 0 A${radius} ${horizon} 0 0 0 ${radius} 0`} opacity=".72" />
      </g>
      <g transform={`translate(${radius * north.x} ${radius * north.y})`}>
        <text y="-5" fill="white" fontWeight="650" fontSize="11" textAnchor="middle">
          N
        </text>
        <path d="M-2.8 1 0-2.6 2.8 1Z" fill="#ffab66" />
      </g>
      {vehicle(pose)}
    </svg>
  )
}
