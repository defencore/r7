# R7 · Rocket Launch Simulator

A browser-only 3D educational model rocket simulator with a 100 Hz flight recorder, OpenRocket and RASP import, and interactive replay. All runtime assets are local. The flight viewport requires WebGL 2. There is no API service or user account.

## Local development

Use Node 24 and npm. Run `npm ci`, then `npm run dev -- --host 127.0.0.1 --port 5174`. Open the address shown by Vite. Keep the same hostname and port to use the same browser storage.

- `npm test` runs the numerical, input and recorder tests.
- `npm run build` type-checks and writes the static site to `dist/`.
- `npm run preview` serves the production build locally.
- `node scripts/preview.mjs` runs end-to-end checks using installed Google Chrome. The server must already be running. Set `R7_URL` to override the default of `http://127.0.0.1:5174/`.

## Flying

1. Choose a rocket and motor. Use **Import** to add .ork designs or .eng motor curves. The example designs under `public/examples/` are original R7 OpenRocket designs with illustrative RASP profiles.
2. Open **Launch setup → Launch point** or **Field & wind → Set launch point**. Enter latitude and longitude in decimal degrees, paste a pair, or drag the pin. South and west are negative. Coordinates outside the simulated 2.048 km square recenter the field. **Default** restores the initial coordinates and keeps the current wind settings. Wind travels toward the selected bearing. Choose **Apply settings**, then set launcher, elevation above the horizon and azimuth clockwise from north. Waypoints and moving balloons are relative to the launch point.
3. Under **Guidance**, choose manual or waypoint flight and enable the Freeform Fin Sets that will respond. The fin limit defaults to ±20°. Combinations of steering and roll share the available travel.
4. Choose the recovery sequence. A timer starts at launch. Altitude triggers apply on descent. The main replaces the drogue. A manual command can override an automatic trigger after guide exit.
5. Launch and use the time multiplier to slow down or accelerate. Scrub the recording or open **Flight log** to inspect charts, events and component attachment forces. CSV export includes all samples.
6. Use **Chase** to look forward from behind the nozzle or **Nose** for a first-person view. Both are locked to the rocket by default. Select the padlock to enable free look, then lock again to recenter. Drag to orbit in the other views, even during replay. The compass at the top of the view tracks the camera. Read the bearing under its center mark. The small map remains north-up, with the same coordinates as the perspective ground.

| Key | Action |
| --- | --- |
| Space | Launch, pause or play |
| ↑ / ↓ before launch | Raise or lower the launch angle by 1°, or 5° with Shift |
| ← / → before launch | Adjust azimuth by 1°, or 5° with Shift |
| A / D | Steer left or right as viewed from the tail |
| W / S | Pitch up or down |
| Q / E | Roll counterclockwise or clockwise as seen from the nozzle |
| 1 through 9, 0 | In Fins, choose 10% through 100% of the fin limit. In Angle hold, choose an angle step from 1′ to 10°. |
| G / M | Deploy drogue or main |
| C | Cycle through cameras |
| R | Reset the current flight and retain setup |

The **FPV** window shows a live view from the nose, including lead diamonds. Its center dot follows the rocket’s direction while you orbit or zoom the main camera. The pitch scale rotates with the horizon. The gold line marks 0° and a gold arrow points toward the horizon when it leaves the scale. At exactly vertical pitch the horizon has no unique direction. The readouts show heading (HDG), pitch (PIT) and roll (ROL), plus altitude (ALT) and speed (SPD) when space allows. Use the diagonal arrows to switch between two window sizes. Click the picture to collapse it and the FPV button to reopen it at the same size. The locked Nose camera hides the duplicate view.

The attitude indicator uses the recorded rocket attitude in every view. It projects world up and down onto the plane perpendicular to the airframe, as seen from the tail. Zero roll starts with UP at the top. A nearly vertical rocket shows a single direction. Orbiting the camera leaves the reading unchanged. A fresh launch centers the onboard cameras and corrects an inverted or end-on external view. Replay keeps the chosen camera angle. Reloading relocks the onboard view. Each flight sample stores a reference axis carried forward with the rocket to prevent unintended camera roll. Older recordings retain their original steering calculations. New runs limit changes in nose direction to 180° per simulated second, including during parachute opening.

Use the sun or moon in the header or **Settings → Dark theme** to change the interface. The theme, settings, imported models, and recordings use browser storage on the current origin. The latest recording and up to five earlier flights are stored as input changes, then replayed with the fixed-step integrator when restoring. Reloading pauses at the last saved sample. New flight keeps your setup and archives the recording. Clearing site data removes local history.

### Placing balloons

Open **Sky targets** before launch. Each balloon has its own starting position. In **Radius & angle**, enter horizontal distance from launch and azimuth clockwise from north. Click or drag the compass to change the angle. **East / North** shows the same point in meters. Negative values mean west or south.

**Altitude** is the height of the balloon center above the field. **Direct distance** includes the difference between that altitude and the rocket’s initial height. Editing it changes the horizontal radius while preserving altitude and direction. A distance smaller than the height difference places the balloon directly above or below the launch point. Each horizontal coordinate stays within ±10,000 m.

**Travel bearing** sets the balloon’s direction of motion independently of its position. New setups accept speeds from 0 to 5,000 m/s. Previously recorded flights retain their original speeds.

### Manual steering

Select **Guidance → Manual** and use the selector on the fin panel to switch modes at any time during live flight. **Fins** is the default. Hold a key to deflect the fins and release it to return them to center.

**Angle hold** captures the nose direction and roll. Each tap of W/S, A/D or Q/E moves the target by one step about its local pitch, yaw or roll axis. Releasing the key leaves the target in place. The step starts at 1°. Choose it from the panel or press 1–9 and 0 for 1′, 2′, 5′, 10′, 15′, 30′, 1°, 2°, 5° or 10° respectively. One degree equals 60 arcminutes. Select **Hold here** to capture the current attitude again.

**Actual** and **Target** show pitch above the horizon, compass heading and roll in degrees and arcminutes. Heading is undefined when the nose points straight up or down. **Δ** measures the angle between the actual and requested nose directions, excluding roll. At steep pitch a small turn can change the compass heading considerably. The simulation still applies fin travel and aerodynamic limits, so reaching or holding the requested angle is not guaranteed. **Waypoints** remains a separate automatic mode.

### Predicted paths

Open **Predicted paths** above the map button or use **Settings**. The three layers work independently in the scene and on the map. Lead points start on and the two path layers start off. The browser remembers your choices. Select the **Trajectory** camera for an overview.

- **Rocket forecast** draws a cyan dashed line from the current flight sample. It follows the current stick command or held attitude, automatic waypoints, wind, servo response and recovery settings. Changing a command updates the forecast even while paused. Long forecasts extend over several frames until touchdown or the ten-minute simulation limit.
- **Balloon paths** draws gold dashes and arrows along the next 15 seconds of each moving balloon’s path. The preview follows simulated drift as well as steady motion. A popped balloon’s path returns when you rewind before contact.
- **Lead points** shows a diamond for each balloon, matched by color and number. A solid **Lead** diamond estimates where that balloon will be when the rocket could cover the straight-line distance at its forecast speeds. The estimate stops at the first parachute opening or the end of the forecast. If the distance cannot be covered, a dashed **Near** diamond marks the balloon’s position at closest approach on the current path. The diamonds are visual guides only. Steering, turning losses and changes in speed can shift the estimate.

On both paths, circles mark positions 1 second (red), 2 seconds (yellow) and 3 seconds (green) ahead of the current frame. The markers move with the replay cursor and stop at the end of each forecast.

With both layers on, each rocket circle connects to the same second on each moving balloon’s path. The line shows the predicted 3D separation in meters. Smaller gaps produce brighter lines. Zooming and rotating the camera leave the values unchanged.

The scene and expanded map show the current distance to each visible balloon, even with paths hidden. **Closest in** estimates the time until the smallest gap on the available forecast, accounting for balloon motion. **At speed** divides the current distance by the rocket’s current speed, assuming straight travel at that speed to the balloon’s present position. A dash means that estimate is unavailable. Neither estimate guarantees contact.

The orange trail shows the flight so far. During replay the white dashed line shows what was recorded later. The cyan forecast uses the command at the cursor and ignores future pilot actions. Forecasts leave the log, flight events and contacts unchanged.

### Fin response

Under **Guidance → Servo model**, choose how the fins respond in Manual or Waypoints mode.

- **Rate limited** moves the fins at up to 180°/s by default. Change **Servo speed** to adjust the limit. When multiple axes move together, the fin with the longest travel determines how long the movement takes.
- **Rate + delay** also delays each command by the selected time, initially 50 ms. The delay changes in 10 ms steps. **Full travel** shows the time between opposite fin limits, excluding the delay.
- **Instant** applies commands immediately. Earlier recordings keep this behavior when replayed.

The defaults are illustrative. In Manual mode you can preview fin movement before a free or air launch. A rail or tube holds the fins centered until release. The 3D model, steering forces and load estimates use the applied deflections. **Flight log → Flight data** compares requested and applied controls at each sample.

### Launch height and direction

Set **Launch angle** from 0° (horizontal) through 90° (vertical) and **Azimuth** clockwise from 0° to 360°. Use the sliders, enter degrees, or use the arrow keys before launch. The stand shows **EL** on both pivot dials and **AZ** on the rotating deck. The arrows beside them follow the mount and hide while dragging the camera. Zoom in with **Close-up** to inspect the scales. The external camera keeps its bearing while the launcher turns. The onboard cameras turn with the vehicle.

The rail and tube guide the rocket until its tail travels the selected length. Free launch uses a stand without a guide. For an air launch choose an initial height above the field and an initial ground speed directed along the rocket’s axis. Altitude is measured at the tail. New recordings start at the physical height of the mount or air release. Earlier recordings retain their original height reference and equations.

**Field elevation** in Launch point or Field & wind is the height of the field above sea level. It defaults to 0 m. Enter it manually. Air density uses field elevation plus flight altitude. Turn off **Ground surface** to allow flight below zero without a touchdown event. Gravity and drag remain active. Density is held constant below −1,000 m above sea level and the simulation ends at 600 seconds.

### Place names

R7 displays the nearest listed town or city within 25 km of the launch point. Locations with no nearby match retain their coordinates. The name is a reference, and the terrain is simulated. No coordinates are sent to a geocoding service.

The local index is derived from [GeoNames](https://www.geonames.org/) [cities5000](https://download.geonames.org/export/dump/cities5000.zip) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The generator removes city sections and former settlements, rounds town centers to four decimal places, sorts by latitude and compresses the result. Run `node scripts/places.mjs /path/to/cities5000.zip` to rebuild `public/places.gz` from a downloaded archive.

## Checking a flight

The translucent telemetry strip shows current altitude, speed, G-load and horizontal range. **Peak** (▲ on small screens) includes every sample from launch through the selected time, even during fast playback. Rewinding also rewinds the peaks. The white arcs follow current values and orange marks hold the peaks. Each scale expands as needed. Hover over a dial to see its range. **Apogee** tracks the highest altitude so far and shows the time of that sample once descent begins. The globe shows a miniature rocket against a fixed horizon and north marker. The orange fin makes roll visible as the model turns. Orbiting the main camera leaves the globe unchanged.

The timeline and **Flight log → Overview** plot altitude (blue), ground speed (green) and G-load (orange) together. All three share the same time axis. Each curve normally runs from zero to its own peak over the entire recording, including later samples during replay. If the altitude curve goes below zero, all visible curves use a shared zero line and each is scaled to its own maximum absolute value. Equal heights on the chart mean equal fractions of the respective peaks. Hover to compare exact values at one instant, or drag to select a sample. Select a name in the legend to hide or restore its curve. At least one curve stays visible.

Expand **Impulse** under **Motor** to check the selected curve, loaded mass, propellant and burnout mass. When a design specifies a motor, R7 also checks the manufacturer and dimensions supplied by the design. A mismatch is flagged in setup. Imported models that predate this check may have only a designation.

In **Flight log**, choose a metric and select **Jump to peak**. The readout follows the selected sample. **Flight data** also shows maxima for the entire recording. **Speed** is the magnitude of the ground-relative velocity, including vertical motion. **Airspeed** is relative to the surrounding air. The launch tube shields the vehicle from wind until exit.

The integrator uses the area under the piecewise linear thrust curve. The mean force for each 0.01 s interval is the change in impulse divided by elapsed time. A short peak on the original curve can exceed all interval means. Propellant use is proportional to delivered impulse. New recordings use the logarithmic mean mass during each interval to account for this change. Earlier recordings retain their original integration rules.

| CSV field | Meaning |
| --- | --- |
| `thrust_N` | Mean thrust during the preceding 0.01 s. Sum all rows times 0.01 to check delivered impulse, including the burnout row. |
| `curve_thrust_N` | Instantaneous curve value at the sample time. A peak between samples appears in the motor details. |
| `impulse_N_s` | Cumulative impulse through the sample |
| `motor_total_impulse_N_s` | Integral over the entire motor curve, even for a partial flight |
| `mass_kg` and `load_mass_kg` | Mass at the end of the interval and effective mass used for acceleration |
| `site_altitude_m`, `altitude_asl_m`, `ground_enabled` | Field elevation, tail height above sea level and whether the field surface is present |
| `site_latitude_deg` and `site_longitude_deg` | Launch coordinates in signed decimal degrees. For older recordings these are derived from the original field offsets relative to the default coordinates. |
| `speed_m_s` and `airspeed_m_s` | Ground-relative and air-relative speed |
| `servo_model`, `servo_speed_deg_s`, `command_delay_ms` | Response mode, travel speed (empty for Instant) and active command delay |
| `pitch_requested`, `yaw_requested`, `roll_requested` | Mixed commands as fractions of the configured limit, from −1 to 1 |
| `pitch`, `yaw`, `roll` | Applied fractions after the servo response |
| `manual_mode` and `angle_step_arcmin` | Manual mode (fins or angle) and selected angular step in arcminutes |
| `target_pitch_deg`, `target_heading_deg`, `target_roll_deg` | Requested attitude in Angle hold. A vertical target has a blank heading. |

## Reading loads

The small **Max fin** and **Lateral** dials show the highest absolute force on any active fin and lateral g. Both retain their own peaks up to the replay cursor. For each axis the white bar and percentage show the applied command. The orange tick marks the requested command. Select the dials to see each active fin’s signed normal force and angle. Orange highlights the fins carrying the highest absolute load at that moment.

**Flight log → Fin loads** shows signed angles, estimated normal forces and each fin’s highest absolute force. Select the peak or its timestamp to inspect that sample. **View in simulator** moves the replay cursor there. The charts use recorded samples at 0.01 s intervals, independently of playback speed.

- **G-load** is the magnitude of velocity change per second minus the gravity vector, divided by 9.80665 m/s². The stationary pad reads 1 g and drag-free, unpowered flight reads 0 g. **Axial** is signed along the thrust axis at the start of the interval, positive toward the nose. **Lateral** is the magnitude perpendicular to that axis. A tilted guide can register lateral support before a turn.
- **Normal** estimates the steering force perpendicular to each fin, signed in its local direction. The model distributes the transverse steering force by planform area, mounting angle and mixed deflection. For evenly spaced sets of three or more fins, the projected components sum to the simulated turn force. A single fin or opposite pair only represents one axis of the simplified steering model. Roll assumes opposing loads with a linear response. The simulation prescribes roll rate and does not resolve hinge torque, structural stress or actuator inertia. Neutral fins can still carry attachment loads.
- **Attachment force** is the magnitude of the estimated load an assembly transfers after accounting for direct forces. The calculation uses the same thrust axis, mean mass and canopy opening as the integrator. Drag is shared by fin area and exposed body length. CSV export includes the shared body load, estimated attachment forces, signed per-fin angles and normal forces, axial g, lateral g and the maximum absolute fin force at each sample.

## Structure

| Module | Responsibility |
| --- | --- |
| `src/types.ts` | Common interfaces and SI units. X is east, Y is up and Z is south. |
| `src/data/` | Bounded archive decoding, OpenRocket XML, RASP curves, bundled designs and their export script |
| `src/physics/` | Pure fixed-step flight integration, drag, mass change, recovery, fin mixing, forces and CSV |
| `src/flight/` | Session state, inputs, playback, targets and model presets |
| `src/vehicle/` | Three.js geometry for rocket parts, pad, rail, tube, flame and canopies |
| `src/scene/` | Camera transforms, field map, ground, sky, paths and rendering |
| `src/ui/` | React controls, timeline, map, dialogs, plots and keyboard guide |

Run `node --experimental-strip-types src/data/export-examples.mjs` to update the model downloads after editing the bundled designs.

## Scope

This is a simplified single-vehicle, single-motor simulation. It interpolates motor impulse, estimates propellant consumption, integrates gravity and air-relative drag, and approximates fin steering and canopy opening. Rocket geometry, air density and mass affect the flight. Unspecified component masses are estimated. Complex assemblies and stages stay together. The renderer simplifies tube profiles. Balloons pop in a burst of confetti on contact. Detection uses the swept rocket body and a simplified envelope, burner and basket. It omits fin tips, fabric ridges and thin ropes. Contact is a visual game event and leaves the recorded motion of the rocket unchanged.

The simulation omits full rotational inertia, structural flex, changing wind layers, staging, compressibility and impact dynamics. Components share the airframe's translational g-load. Attachment forces are estimates. The touchdown sample keeps the last approach velocity. Flight duration is capped at ten simulated minutes. Export a CSV for a permanent record. Do not use these predictions to validate a real flight.

## GitHub Pages

The production URL is [https://r7.defencore.com/](https://r7.defencore.com/). The site uses relative asset URLs and needs no server-side routes. Local flights and imported models stay in browser storage on the origin where they were created.

### Repository setup

1. In [Settings → Pages](https://github.com/defencore/r7/settings/pages), choose **GitHub Actions** as the publishing source.
2. Save `r7.defencore.com` as the **Custom domain**. GitHub manages the domain in Pages settings for Actions deployments.
3. Verify that the DNS record for `r7` is a CNAME pointing to `defencore.github.io`. Enable **Enforce HTTPS** once the certificate is available.

### Release checks

Run `npm ci`, `npm test` and `npm run build` with Node 24. For a local browser check, start `npm run preview -- --host 127.0.0.1 --port 4174 --strictPort` and run `R7_URL=http://127.0.0.1:4174/ node scripts/preview.mjs` in another terminal.

The [Pages workflow](.github/workflows/pages.yml) runs on pushes to `main` or a manual dispatch. It publishes only `dist/` after tests and the production build pass. The build includes the logo, the local place index and downloads for the bundled examples from `public/`. Keep personal models, exports and credentials outside the repository. When adding a bundled example, regenerate its file and include it in the exceptions in `.gitignore`.
