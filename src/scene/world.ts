import * as T from 'three'
import { createAtlas, type Tree } from './atlas'
import { disposeObject } from '../vehicle'

let source: HTMLCanvasElement
const trees: Tree[] = []
export function atlas() {
  return (source ??= createAtlas(trees))
}

// Draw nearby landmarks from the map in two batches, leaving the pad clear.
function createWoodland() {
  const group = new T.Group()
  const crowns = new T.InstancedMesh(
    new T.DodecahedronGeometry(1),
    new T.MeshLambertMaterial(),
    trees.length,
  )
  const trunks = new T.InstancedMesh(
    new T.CylinderGeometry(0.06, 0.1, 1, 5),
    new T.MeshLambertMaterial({ color: '#846548' }),
    trees.length,
  )
  group.add(trunks, crowns)
  const pose = new T.Object3D()
  let lastEast: number, lastNorth: number
  function place(east: number, north: number) {
    if (lastEast === east && lastNorth === north) return
    lastEast = east
    lastNorth = north
    let i = 0
    for (const tree of trees) {
      const x = tree.x - east,
        z = tree.z + north
      const distance = Math.hypot(x, z)
      if (distance < 80 || distance > 800) continue
      const r = tree.radius * 0.65
      pose.position.set(x, r * 0.7, z)
      pose.scale.set(r, 1.4 * r, r)
      pose.rotation.y = x * 0.15
      pose.updateMatrix()
      trunks.setMatrixAt(i, pose.matrix)
      pose.position.y = r * 1.68
      pose.scale.y = r * (1.15 + 0.2 * Math.sin(z))
      pose.updateMatrix()
      crowns.setMatrixAt(i, pose.matrix)
      crowns.setColorAt(
        i++,
        new T.Color().setHSL(0.27 + 0.045 * Math.sin(x), 0.32, 0.34 + 0.07 * Math.sin(z)),
      )
    }
    for (const batch of [trunks, crowns]) {
      batch.count = i
      batch.instanceMatrix.needsUpdate = true
      batch.computeBoundingSphere()
    }
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true
  }
  return {
    group,
    place,
    dispose() {
      trunks.dispose()
      crowns.dispose()
    },
  }
}

function groundTexture(image: HTMLCanvasElement) {
  const tex = new T.CanvasTexture(image)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}

// One meter per source pixel. The same canvas drives the 3D terrain and
// north-up plan view. Add a separate, detailed layer close to the launch pad.
function closeGround() {
  const c = document.createElement('canvas')
  c.width = c.height = 1024
  const ctx = c.getContext('2d')!
  ctx.translate(512, 512)
  ctx.fillStyle = '#abcf83'
  ctx.fillRect(-512, -512, 1024, 1024)
  let seed = 7
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 45000; i++) {
    ctx.fillStyle = ['#63944c4d', '#8ab7604d', '#fffdaa66', '#6aa35433'][i % 4]
    ctx.fillRect(rand() * 1024 - 512, rand() * 1024 - 512, 1 + rand() * 4, 2 + rand() * 6)
  }
  ctx.strokeStyle = '#ffffffba'
  ctx.lineWidth = 3
  ctx.setLineDash([12, 10])
  for (const r of [64, 128, 256, 384]) {
    ctx.beginPath()
    ctx.arc(0, 0, r, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.fillStyle = 'white'
  ctx.font = 'bold 24px sans-serif'
  ctx.textAlign = 'center'
  for (const s of ['N', 'E', 'S', 'W']) {
    ctx.fillText(s, 0, -143)
    ctx.rotate(Math.PI / 2)
  }
  const shadow = ctx.createRadialGradient(0, 0, 5, 0, 0, 54)
  shadow.addColorStop(0, '#26381891')
  shadow.addColorStop(1, '#26381800')
  ctx.fillStyle = shadow
  ctx.fillRect(-54, -54, 108, 108)
  const edge = ctx.createRadialGradient(0, 0, 385, 0, 0, 510)
  edge.addColorStop(0, '#000')
  edge.addColorStop(1, '#0000')
  ctx.globalCompositeOperation = 'destination-in'
  ctx.fillStyle = edge
  ctx.fillRect(-512, -512, 1024, 1024)
  return c
}

export function createWorld() {
  const group = new T.Group()
  // Sample the atlas and the pad markings on a single surface. Two planes
  // separated by 0.5 mm fought for the same depth samples during an orbit.
  const field = groundTexture(atlas())
  field.wrapS = field.wrapT = T.MirroredRepeatWrapping
  const detail = groundTexture(closeGround())
  const site = new T.Vector2()
  const region = new T.Mesh(
    new T.PlaneGeometry(2048 * 9, 2048 * 9, 144, 144),
    new T.ShaderMaterial({
      fog: true,
      uniforms: {
        ...T.UniformsUtils.clone(T.UniformsLib.fog),
        field: { value: field },
        detail: { value: detail },
        site: { value: site },
      },
      vertexShader: `
        #include <fog_pars_vertex>
        varying vec2 metres;
        void main() {
          metres = position.xy;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        #include <fog_pars_fragment>
        uniform sampler2D field, detail;
        uniform vec2 site;
        varying vec2 metres;
        void main() {
          vec3 ground = texture2D(field, (metres + site) / 2048. + 4.5).rgb;
          vec4 patchColor = texture2D(detail, metres / 8. + .5);
          float fade = 1. - smoothstep(3.9, 4., length(metres));
          gl_FragColor = vec4(mix(ground, patchColor.rgb, patchColor.a * fade), 1.);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    }),
  )
  region.rotation.x = -Math.PI / 2
  const woodland = createWoodland()
  group.add(region, woodland.group)
  const sky = new T.Mesh(
    new T.SphereGeometry(1, 48, 24),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      vertexShader: `
    varying vec3 ray;
    void main(){
      ray=position;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`,
      fragmentShader: `
    varying vec3 ray;
    float rand(vec2 st){
      vec3 q=fract(vec3(st.xyx)*.1031);
      q+=dot(q,q.yzx+33.33);
      return fract((q.x+q.y)*q.z);
    }
    float noise(vec2 p){
      vec2 id=floor(p),f=fract(p);
      f=f*f*(3.-2.*f);
      return mix(mix(rand(id),rand(id+vec2(1,0)),f.x),mix(rand(id+vec2(0,1)),rand(id+1.),f.x),f.y);
    }
    void main(){
      vec3 d=normalize(ray);
      if(d.y <= 0.) { gl_FragColor=vec4(.79,.905,.985,1.); return; }
      float h=clamp(d.y,0.,1.);
      vec3 col=mix(vec3(.79,.905,.985),vec3(.125,.52,.916),pow(h,.45));
      col=mix(col,vec3(.07,.32,.68),h*h*.6);
      vec2 p=d.xz*3.9/(h+.18);
      float clouds=.55*noise(p)+.26*noise(p*2.1)+.13*noise(p*5.2)+.06*noise(p*14.);
      float edge=smoothstep(.5,.73,clouds)*smoothstep(.003,.13,h);
      col=mix(col,vec3(.96,.984,1.),edge*.87);
      float sun=max(0.,dot(d,normalize(vec3(.6,.34,-.78))));
      col+=vec3(1.,.92,.7)*(.1*pow(sun,26.)+.42*pow(sun,530.)+.75*smoothstep(.99955,.99967,sun));
      gl_FragColor=vec4(col,1.);
    }`,
    }),
  )
  // Let opaque ground and models reject hidden sky fragments first.
  sky.renderOrder = 1
  group.add(sky)
  const fog = new T.FogExp2('#cadff4', 0.00083)
  return {
    group,
    fog,
    update(
      camera: T.PerspectiveCamera,
      platform: number,
      span: number,
      east: number,
      north: number,
      ground: boolean,
    ) {
      region.visible = woodland.group.visible = ground
      site.set(east, north)
      if (ground) woodland.place(east, north)
      group.position.y = -platform
      sky.position.copy(camera.position)
      sky.position.y += platform
      // A wide trajectory view can show a larger span without moving the
      // camera back. Keep the entire sky dome inside its far clip plane.
      sky.scale.setScalar(Math.min(span * 75 + 6000, camera.far * 0.95))
    },
    dispose() {
      field.dispose()
      detail.dispose()
      woodland.dispose()
      disposeObject(group)
    },
  }
}
