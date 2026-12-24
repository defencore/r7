// Regenerate the downloadable fixtures from the typed catalog.
import { writeFileSync } from 'node:fs'
import { exampleFilename, rockets, motors } from './examples.ts'

const save = (name, text) =>
  writeFileSync(new URL('../../public/examples/' + name, import.meta.url), text)
const number = (n) => Number(n.toFixed(7))
const tag = (name, text) => `<${name}>${text}</${name}>`
const board = '<material type="bulk" density="680" group="PaperProducts">Cardboard</material>'
const balsa = '<material type="bulk" density="170" group="Woods">Balsa</material>'

function exportModel(model, motor) {
  const config = model.id.slice(0, -1) + '9'
  const [r, g, b] = model.color
    .slice(1)
    .match(/../g)
    .map((s) => parseInt(s, 16))
  const paint = `<appearance><paint red="${r}" green="${g}" blue="${b}" alpha="255"/><shine>0.4</shine></appearance>`
  const white = '<appearance><paint red="248" green="249" blue="250" alpha="255"/></appearance>'
  const subcomponents = model.parts.slice(2)
  function component(part, indent) {
    const data = [tag('name', part.name), tag('id', part.id)]
    if (subcomponents.includes(part)) {
      data.push(`<axialoffset method="top">${number(part.offset - model.noseLength)}</axialoffset>`)
    }
    if (part.type !== 'masscomponent') {
      data.push(tag('overridemass', part.mass), tag('overridesubcomponentsmass', 'false'))
    }
    if (part.type === 'nosecone') {
      data.push(
        paint,
        balsa,
        tag('length', part.length),
        tag('thickness', 'filled'),
        tag('shape', model.noseShape),
        tag('aftradius', model.diameter / 2),
      )
    } else if (part.type === 'bodytube') {
      data.push(
        white,
        board,
        tag('length', number(part.length)),
        tag('thickness', 0.001),
        tag('radius', model.diameter / 2),
        '<subcomponents>\n' +
          subcomponents.map((p) => component(p, indent + '    ')).join('\n') +
          '\n' +
          indent +
          '  </subcomponents>',
      )
    } else if (part.type === 'parachute') {
      data.push(
        tag('packedlength', number(part.length)),
        tag('packedradius', number(model.diameter * 0.36)),
        '<material type="surface" density="0.067" group="Fabrics">Ripstop nylon</material>',
        tag('deployevent', 'apogee'),
        tag('diameter', model.chuteDiameter),
        tag('linecount', 6),
        tag('linelength', model.chuteDiameter),
      )
    } else if (part.type === 'masscomponent') {
      data.push(
        tag('packedlength', number(part.length)),
        tag('packedradius', number(model.diameter * 0.35)),
        tag('mass', part.mass),
      )
    } else if (part.type === 'innertube') {
      data.push(
        board,
        tag('length', part.length),
        tag('outerradius', number(motor.diameter / 2 + 0.0006)),
        tag('thickness', 0.0006),
        '<motormount>',
        '  <ignitionevent>automatic</ignitionevent>',
        `  <motor configid="${config}">`,
        '    ' + tag('manufacturer', motor.manufacturer),
        '    ' + tag('designation', motor.name),
        '    ' + tag('diameter', motor.diameter),
        '    ' + tag('length', motor.length),
        '    <delay>5</delay>',
        '  </motor>',
        '</motormount>',
      )
    } else if (part.type === 'freeformfinset') {
      const fins = model.fins.find((f) => f.id === part.id)
      data.push(
        paint,
        balsa,
        tag('fincount', fins.count),
        tag('thickness', 0.003),
        tag('rotation', (fins.rotation * 180) / Math.PI),
        '<finpoints>',
        ...fins.points.map(([x, y]) => `  <point x="${x}" y="${y}"/>`),
        '</finpoints>',
      )
    }
    return `${indent}<${part.type}>\n${data.map((line) => indent + '  ' + line).join('\n')}\n${indent}</${part.type}>`
  }
  return `<?xml version="1.0" encoding="utf-8"?>
<openrocket version="1.10" creator="R7">
  <rocket>
    <name>${model.name}</name>
    <id>${model.id}</id>
    <designer>R7</designer>
    <motorconfiguration configid="${config}" default="true">
      <stage number="0" active="true"/>
    </motorconfiguration>
    <subcomponents>
      <stage>
        <name>Sustainer</name>
        <id>${model.id.slice(0, -1)}8</id>
        <subcomponents>
${model.parts
  .slice(0, 2)
  .map((p) => component(p, '          '))
  .join('\n')}
        </subcomponents>
      </stage>
    </subcomponents>
  </rocket>
</openrocket>
`
}

for (const rocket of rockets) {
  save(
    exampleFilename(rocket),
    exportModel(
      rocket,
      motors.find((m) => m.name === rocket.motor),
    ),
  )
}
save(
  'motors.eng',
  motors
    .map(
      (m) =>
        '; R7 synthetic profile for simulation only.\n' +
        `${m.name} ${m.diameter * 1000} ${m.length * 1000} 5 ${m.propellant} ${m.mass} ${m.manufacturer}\n` +
        m.curve.map(([t, thrust]) => `  ${t}  ${thrust}`).join('\n') +
        '\n',
    )
    .join(''),
)
