import { CircleHelp, Settings2 } from 'lucide-react'
import { Dialog, Toggle } from './Fields'
import type { View } from '../scene/camera'
import { PredictionSwitches } from './PredictionControls'

export function Help({ close }: { close: () => void }) {
  return (
    <Dialog title="Simulator guide" icon={<CircleHelp />} close={close}>
      <div className="guide">
        <h3>Start a flight</h3>
        <p>
          After importing files, choose the design in Library → Rockets. Selecting a motor alone keeps
          the current rocket. If the design includes a matching profile, Motor shows “From .ork”. You can
          switch to an imported .eng profile in the same list.
        </p>
        <p>
          Pick a rocket and motor. Under Launch setup, select Launch point. Pick a spot on the map or
          enter latitude and longitude in decimal degrees. South and west are negative. Default restores
          the original coordinates and keeps your wind settings. Choose Apply settings. Launch angle is
          above the horizon. Azimuth and wind direction are measured clockwise from north. Press Launch
          or Space.
        </p>
        <p>
          Field &amp; wind lets you change wind speed with height and add repeatable gusts. Speed at 1 km
          is measured above the field. Restore steady wind keeps the field speed and direction. The wind
          reading in the flight view follows the rocket.
        </p>
        <h3>Set the launcher</h3>
        <p>
          Use the arrows beside the elevation (EL) and azimuth (AZ) scales or the arrow keys before
          launch. Up and down set the angle from 0° to 90°. Left turns the launcher counterclockwise and
          right turns it clockwise. Hold Shift for 5° steps. A rail or tube guides the rocket until its
          tail clears the end. Free launch starts on a stand without a guide.
        </p>
        <p>
          Air launch sets the initial height above the field and speed along the rocket’s axis. Field
          elevation is measured from sea level and affects air density. The altitude dial measures height
          above the field at the tail, including the height of the mount. With Ground surface off the
          rocket can descend below zero. Gravity and drag still apply.
        </p>
        <h3>Watch and steer</h3>
        <p>
          Flight aids start off. Open Settings to turn on individual aids. Use the Field map button to
          show the map. The browser remembers your choices.
        </p>
        <p>
          The blue ring marks the center of gravity (CG). The red ring marks the estimated center of
          pressure (CP). Red lines show the hinge axes of selected fins before launch. Under Settings →
          Rocket markers, you can hide each type of marker separately.
        </p>
        <p>
          Drag to orbit in Follow, Close-up or Trajectory, including during replay. Follow keeps the
          rocket in view. Zoom in with Close-up to inspect the launcher dials before liftoff. In flight,
          Close-up shows the vehicle at its original scale. Trajectory frames the flight path. Scroll or
          use + and − to zoom. The compass at the top shows the direction the camera faces. The center
          mark gives its bearing clockwise from north.
        </p>
        <p>
          Chase looks forward from behind the nozzle. Nose looks straight ahead. Both cameras lock to the
          rocket and follow its pitch and roll. Select the padlock to look around, then lock again to
          face forward. Use + and − to zoom while locked. The FPV window on the right keeps looking
          straight ahead from the nose as you orbit. The gold line marks the horizon. When it leaves the
          scale, a gold arrow points toward 0°. The lower strip shows heading, pitch and roll. Larger
          windows also show altitude and speed. Use the diagonal arrows to change the window size. Click
          the picture to collapse it or the FPV button to reopen it.
        </p>
        <p>
          In Sky targets, set Radius along the ground and Azimuth clockwise from north, or switch to East
          / North for coordinates in meters. Drag the small compass to change direction. Direct distance
          measures from the launch position to the balloon center. Editing it adjusts the radius at the
          current altitude. Travel bearing sets the direction of motion independently.
        </p>
        <p>
          A balloon pops when the rocket touches it. Rewind to see the balloon again, or select the pop
          in Flight log to review that moment. The label above a balloon shows its current distance from
          the rocket. Closest in predicts when they will be nearest on the forecast path. At speed
          divides the current distance by rocket speed. A dash means the estimate is unavailable.
        </p>
        <p>
          Open Predicted paths beside the map button. The cyan rocket forecast follows the current
          command, automatic waypoints and recovery settings. Later steering or manual deployment can
          change the route. Gold dashes show the next 15 seconds of balloon motion. Circles mark
          positions 1 second (red), 2 seconds (yellow) and 3 seconds (green) ahead of the current frame.
          With both paths on, lines connect matching times. Each line shows the predicted distance in
          meters, including the height difference. Brighter lines mean closer passes.
        </p>
        <p>
          Lead points adds a diamond for each balloon in the scene and on the map. Match the balloon
          number and color. A solid Lead diamond estimates where to fly using the forecast speed and
          balloon motion. A dashed Near diamond shows where the balloon will be at closest approach when
          there is no lead estimate. You still steer the rocket.
        </p>
        <p>
          The round instrument shows the rocket’s attitude as seen from its tail. Blue is sky and brown
          is ground. UP and DOWN follow the airframe as it rolls. Moving the camera leaves the reading
          unchanged. A nearly vertical nose shows just one direction. Pitch is above the dial and
          vertical speed is below.
        </p>
        <p>
          The fictional field map shows north at the top. Open the inset for a larger view. The 3D ground
          uses the same local map. HDG is heading from north, PIT is elevation above the horizon, and ROL
          is roll.
        </p>
        <p>
          Under Guidance, select one or more Freeform Fin Sets. In Manual mode, choose Fins on the flight
          panel to steer directly. Number keys scale the fin limit in 10% steps. For example, 5 with a
          ±20° limit gives ±10°. Hold a steering key to deflect the fins. Release it to let them return
          to center. Steer as viewed from the tail. Waypoints use east, altitude and north coordinates in
          meters. Try 0.1× speed during powered flight.
        </p>
        <p>
          In flight, the Fins panel shows the roll angle and current roll rate in degrees per second.
          Positive rates mean clockwise rotation as seen from the tail. Release Q or E and watch the rate
          as the fins center. The rocket can keep spinning even when the roll bar reads 0%.
        </p>
        <h3>Move fins along the body</h3>
        <p>
          Before launch, open Fin positions. Drag a slider, use the 1 mm arrows or enter a shift in
          millimetres. Negative values move the row toward the nose, positive values toward the tail.
          Each flight keeps its own layout. Reset all positions restores the original design.
        </p>
        <h3>Assign fin controls</h3>
        <p>
          Under Guidance → Freeform Fin Sets, use Auto to choose which axes each set follows. With two
          sets, Split controls assigns pitch and yaw to the first and roll to the second. Test W/S, A/D
          and Q/E on the launcher and open the live fin readings to see each angle.
        </p>
        <p>
          Choose By pair to assign opposite fins together, such as 1 and 3 on a four-fin set. Odd counts
          use By fin. Reverse flips a command and Off disables it for that pair or fin. Reset controls
          restores Auto with all three axes for the selected sets.
        </p>
        <h3>Hold a direction</h3>
        <p>
          Switch from Fins to Angle hold to capture the current direction and roll. Each tap of W/S, A/D
          or Q/E moves the target by one step. Release the key to keep the new target. Choose a step from
          1′ to 10° with the selector or number keys. One degree equals 60 arcminutes. Hold here captures
          the current attitude again.
        </p>
        <p>
          Actual and Target show pitch, compass heading and roll. Δ is the angle between the nose and the
          requested direction. Heading is undefined at vertical. The simulated fins have limited travel
          and may be unable to maintain the requested attitude.
        </p>
        <h3>Set the servo response</h3>
        <p>
          In Manual and Waypoints, Servo speed sets the unloaded rate of travel. Rate + delay adds a wait
          before each command takes effect. Stall torque sets the maximum torque of each simulated servo.
          An opposing load can slow or stop its motion. Instant applies commands immediately without a
          torque limit. The defaults are illustrative simulation settings.
        </p>
        <p>
          Unloaded travel estimates the time between opposite fin limits without load or delay. The
          simulation updates every 10 ms. Open Flight log → Flight data to compare requested and applied
          controls at each sample. In Manual → Fins, test W/S, A/D and Q/E on the launcher while the
          arrow keys change its direction. At launch the arrows switch to steering. The fins center until
          the rocket leaves the rail or tube.
        </p>
        <p>
          Under Freeform Fin Sets, move each selected set’s Hinge slider to position its red axis. The
          scale runs from the front of the outline (0%) to the rear (100%). The red marks disappear at
          launch. Moving the axis changes the lever arm of the air load on the fin. The estimated moment
          can change sign as the axis passes the point where the load acts.
        </p>
        <p>
          If a small control surface runs along the trailing edge of a larger fin, select only the rear
          set under Guidance. For matching outlines, Model as trailing edge lets the fixed fin share the
          load while the rear surface moves. This is an estimate based on the shapes in the design. Turn
          it off to compare the rear surface on its own.
        </p>
        <h3>Inspect loads</h3>
        <p>
          In Fins mode, white bars and percentages show applied pitch, yaw and roll. Orange marks show
          the requested controls. The Max fin and Lateral dials keep their peaks up to the current point
          in the flight.
        </p>
        <p>
          G-load shows the total accelerometer reading. The pad supports the rocket at 1 g. An air
          release starts at a 0 g baseline until the first 0.01 s interval ends. Unpowered free fall
          without drag reads 0 g. Axial and lateral loads use the body axis at the start of the interval.
          Axial g is positive toward the nose.
        </p>
        <p>
          Max fin shows the largest estimated steering force on one blade in newtons. Expand it for
          individual deflections and signed forces. In Flight log, open Fin loads and choose a peak to
          inspect the exact sample. Use View in simulator to replay it. In Component loads, choose a peak
          to see when an assembly first reached its maximum estimated attachment force. These estimates
          exclude local stress and ground impact.
        </p>
        <p>
          Hinge shows the estimated aerodynamic moment in N·m. A positive moment tends to increase the
          displayed fin angle. Servo shows the magnitude of that moment as a percentage of stall torque.
          A value above 100% means the load exceeds the simulated servo’s capacity. Root measures bending
          at the attachment and can show an overload even with zero steering force.
        </p>
        <p>
          Airflow acts on fixed fins even with steering off. A stall reduces the fin’s response and adds
          drag until the local flow angle falls. Sustained overload can tear freeform fins off. Guidance
          → Simulate fin loss starts on, including for imports. Turn it off to keep overload warnings
          without damage. R7 uses an estimated limit. Applied shows N/A when no attached fin in the
          selected sets responds to that axis. The target remains visible. At the moment a fin detaches,
          Fin loads still shows the force it carried during the last interval.
        </p>
        <p>
          Rotation includes roll. From v19, fast turns use extra rotation steps between recorded samples.
          Angular speed counts these steps, including complete turns. Roll rate shows signed spin about
          the body axis. Its peak is the largest magnitude in either direction. Flight data also shows
          roll acceleration from three consecutive samples.
        </p>
        <p>
          After a fin detaches, the center of mass can move off the motor axis. This changes how thrust
          turns the rocket. In Flight log → Flight data, select CG offset to see the shift in
          millimeters. Rotational dynamics shows its direction and the full inertia tensor. Earlier
          recordings keep their original motion model.
        </p>
        <p>
          In Flight log, Flex illustrates body bending and fin vibration using relative loads from your
          recording. Use the slider or play it at quarter speed.
        </p>
        <p>
          In Flow, select a time on the chart to see the model’s silhouette in a coarse 2D flow
          simulation. Flight angle uses the direction of airflow in the pitch plane. Axial points the
          nose into the flow. Compare speed, relative pressure and vorticity, or switch to the reference
          cylinder. The tunnel uses its own speed and clock. The fin readings below it come from the
          recorded flight. Neither display changes the trajectory or predicts structural failure.
        </p>
        <h3>Recover and replay</h3>
        <p>
          A canopy can tear under load as it opens. A torn drogue leaves the main available. A torn main
          ends parachute recovery for that flight. Inspect Canopy load in Flight data. Fin and canopy
          strength are illustrative estimates.
        </p>
        <p>
          The flight log marks the highest recorded tail altitude as Apogee. Touchdown occurs when the
          body, nose or a remaining fin touches the ground. The tail may still be above the field.
        </p>
        <p>
          Set a main parachute alone or a drogue followed by a main. Automatic apogee and descent
          altitude triggers wait for burnout. Timers run from launch. Use the in-flight buttons to
          override the trigger after leaving the guide. Drag the timeline to pause and inspect a recorded
          frame. Use Flight log to jump to events or export data. R7 saves your setup and recording in
          this browser. After touchdown, choose Replay to review the flight or New flight to launch again
          with the same settings.
        </p>
        <div className="keyList">
          {[
            ['Space', 'Launch, pause or play'],
            ['↑ / ↓', 'Adjust launch angle before flight'],
            ['← / →', 'Turn the launcher before flight'],
            ['C', 'Cycle cameras'],
            ['A / D', 'Steer left or right'],
            ['W / S', 'Pitch up or down'],
            ['Q / E', 'Roll counterclockwise or clockwise'],
            ['1–9 / 0', '10–90% or 100% of the fin limit'],
            ['M / G', 'Deploy main or drogue'],
            ['R', 'Reset flight'],
            ['Esc', 'Close panel or exit full view'],
          ].map(([key, text]) => (
            <div className="row" key={key}>
              {text}
              <kbd>{key}</kbd>
            </div>
          ))}
        </div>
        <h3>About the model</h3>
        <p>
          A nearby place name comes from the local{' '}
          <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">
            GeoNames
          </a>{' '}
          index (cities5000, filtered and rounded under{' '}
          <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
            CC BY 4.0
          </a>
          ). The nearest listed place within 25 km is a reference point. The field itself is fictional.
        </p>
        <p>
          This educational simulation uses a single rigid vehicle, one motor, estimated drag and
          simplified fin steering. Dimensions and masses may be estimated on import. The example motors
          are illustrative. Do not use R7 to validate a real launch.
        </p>
        <p>
          Altitude is relative to the field. New flights use standard pressure and temperature at the
          height above sea level to calculate density and the local speed of sound. Wind is uniform. In
          Flight log, select Mach to see when airspeed crosses the speed of sound. The simulation
          approximates wave drag and changes in fin response with smooth curves. It does not resolve
          individual shock waves or heating.
        </p>
      </div>
    </Dialog>
  )
}

const rocketMarkers = [
  ['showCG', 'Center of gravity (CG)'],
  ['showCP', 'Center of pressure (CP)'],
  ['showHinges', 'Fin hinge axes'],
] as const

export function Settings({
  close,
  dark,
  changeTheme,
  view,
  change,
  reset,
}: {
  close: () => void
  dark: boolean
  changeTheme: (enabled: boolean) => void
  view: View
  change: (patch: Partial<View>) => void
  reset: () => void
}) {
  return (
    <Dialog title="Simulator settings" icon={<Settings2 />} close={close}>
      <Toggle label="Dark theme" value={dark} change={changeTheme} />
      <Toggle
        label="Launch direction guide"
        value={view.showGuide}
        change={(showGuide) => change({ showGuide })}
      />
      <Toggle label="Flight path" value={view.showTrail} change={(showTrail) => change({ showTrail })} />
      <Toggle
        label="First-person window"
        value={view.showFirstPerson}
        change={(showFirstPerson) => change({ showFirstPerson })}
      />
      <PredictionSwitches view={view} change={change} />
      <Toggle
        label="Windsock on the field"
        value={view.showWind}
        change={(showWind) => change({ showWind })}
      />
      <section className="rocketMarkers" aria-labelledby="rocketMarkersTitle">
        <h3 id="rocketMarkersTitle">Rocket markers</h3>
        {rocketMarkers.map(([key, label]) => (
          <label className="switchRow" key={key}>
            <span className={key}>
              {label}
              {key === 'showCP' && <small id="cpEstimate">Estimated</small>}
            </span>
            <input
              role="switch"
              type="checkbox"
              aria-label={label}
              aria-describedby={key === 'showCP' ? 'cpEstimate' : undefined}
              checked={view[key]}
              onChange={(e) => change({ [key]: e.target.checked })}
            />
          </label>
        ))}
      </section>
      <div className="row settingReset">
        <span>Restore the original setup and view</span>
        <button className="outlined" onClick={reset}>
          Restore defaults
        </button>
      </div>
    </Dialog>
  )
}
