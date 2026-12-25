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
3. Under **Guidance**, choose manual or waypoint flight and enable the Freeform Fin Sets that will respond. The fin limit defaults to ±20°. Use **Split controls** on a two-set design to give roll its own set.
4. Choose the recovery sequence. A timer starts at launch. Altitude triggers apply on descent. The main replaces the drogue. A manual command can override an automatic trigger after guide exit.
5. Launch and use the time multiplier to slow down or accelerate. Scrub the recording or open **Flight log** to inspect charts, events and component attachment forces. CSV export includes all samples.
6. Use **Chase** to look forward from behind the nozzle or **Nose** for a first-person view. Both are locked to the rocket by default. Select the padlock to enable free look, then lock again to recenter. Drag to orbit in the other views, even during replay. The compass at the top of the view tracks the camera. Read the bearing under its center mark. The small map remains north-up, with the same coordinates as the perspective ground.

| Key | Action |
| --- | --- |
| Space | Launch, pause or play |
| ↑ / ↓ before launch | Raise or lower the launch angle by 1°, or 5° with Shift |
| ← / → before launch | Adjust azimuth by 1°, or 5° with Shift |
| ↑ / ↓ and ← / → after launch | Control pitch and yaw in Manual mode |
| A / D | Steer left or right as viewed from the tail |
| W / S | Pitch up or down |
| Q / E | Roll counterclockwise or clockwise as seen from the nozzle |
| 1 through 9, 0 | In Fins, choose 10% through 100% of the fin limit. In Angle hold, choose an angle step from 1′ to 10°. |
| G / M | Deploy drogue or main |
| C | Cycle through cameras |
| R | Reset the current flight and retain setup |

The launch guide, flight path, FPV window, prediction layers, windsock and field map start off. Use **Settings** to enable individual aids and the **Field map** button to show the map. **Restore defaults** turns all of them off again.

The **FPV** window shows a live view from the nose, including lead diamonds when enabled. Its center dot follows the rocket’s direction while you orbit or zoom the main camera. The pitch scale rotates with the horizon. The gold line marks 0° and a gold arrow points toward the horizon when it leaves the scale. At exactly vertical pitch the horizon has no unique direction. The readouts show heading (HDG), pitch (PIT) and roll (ROL), plus altitude (ALT) and speed (SPD) when space allows. Use the diagonal arrows to switch between two window sizes. Click the picture to collapse it and the FPV button to reopen it at the same size. The locked Nose camera hides the duplicate view.

The attitude indicator uses the recorded rocket attitude in every view. It projects world up and down onto the plane perpendicular to the airframe, as seen from the tail. Zero roll starts with UP at the top. A nearly vertical rocket shows a single direction. Orbiting the camera leaves the reading unchanged. A fresh launch centers the onboard cameras and corrects an inverted or end-on external view. Replay keeps the chosen camera angle. Reloading relocks the onboard view. Each flight sample stores a reference axis carried forward with the rocket to prevent unintended camera roll. Older recordings retain their original steering calculations. From v19, rapid rotation can use several attitude updates within one recorded interval.

Use the sun or moon in the header or **Settings → Dark theme** to change the interface. The theme, settings, imported models, and recordings use browser storage on the current origin. The latest recording and up to five earlier flights are stored as input changes, then replayed with the fixed-step integrator when restoring. Reloading pauses at the last saved sample. New flight keeps your setup and archives the recording. Clearing site data removes local history.

### Managing imported models

Open **Library → Rockets** or **Library → Motors**. Imports appear above the R7 examples, newest first. Use the import number, filename (when available) and check mark on the selected item to distinguish copies with the same name.

Choose the design under **Rockets** after import. Selecting a motor alone keeps the current rocket. For a zipped .ork, R7 looks up the default motor’s referenced RockSim profile in `thrustcurves/`. A matching profile stays with the design and appears as **From .ork** in the motor selector. You can switch to a separate .eng profile there. Reimport an older design to read its embedded profile, or continue using its matching .eng file.

Use the trash button to remove one copy, or **Clear imported** to remove all imports on the current tab. Confirm the removal or choose **Cancel**. This only changes the library in this browser. Your original files, R7 examples and recorded flights stay available.

Removing the rocket selected before launch switches the setup to Astra X1. Removing the selected motor picks a replacement from the remaining profiles. A flight already in progress keeps its own rocket and motor through replay and reload. The recorder keeps a copy of removed items for as long as a saved flight needs them.

### Placing balloons

Open **Sky targets** before launch. Each balloon has its own starting position. In **Radius & angle**, enter horizontal distance from launch and azimuth clockwise from north. Click or drag the compass to change the angle. **East / North** shows the same point in meters. Negative values mean west or south.

**Altitude** is the height of the balloon center above the field. **Direct distance** includes the difference between that altitude and the rocket’s initial height. Editing it changes the horizontal radius while preserving altitude and direction. A distance smaller than the height difference places the balloon directly above or below the launch point. Each horizontal coordinate stays within ±10,000 m.

**Travel bearing** sets the balloon’s direction of motion independently of its position. New setups accept speeds from 0 to 5,000 m/s. Previously recorded flights retain their original speeds.

### Manual steering

Select **Guidance → Manual** and use the selector on the fin panel to switch modes at any time during live flight. **Fins** is the default. Hold a key to deflect the fins and release it to return them to center.

**Angle hold** captures the nose direction and roll. From physics v13, the controller uses the same nose direction as the attitude display, even when the air-relative flight path differs in a crosswind. Each tap of W/S, A/D or Q/E moves the target by one step about its local pitch, yaw or roll axis. Releasing the key leaves the target in place. The step starts at 1°. Choose it from the panel or press 1–9 and 0 for 1′, 2′, 5′, 10′, 15′, 30′, 1°, 2°, 5° or 10° respectively. One degree equals 60 arcminutes. Select **Hold here** to capture the current attitude again.

**Actual** and **Target** show pitch above the horizon, compass heading and roll in degrees and arcminutes. Heading is undefined when the nose points straight up or down. **Δ** measures the angle between the actual and requested nose directions, excluding roll. At steep pitch a small turn can change the compass heading considerably. The simulation still applies fin travel and aerodynamic limits, so reaching or holding the requested angle is not guaranteed. **Waypoints** remains a separate automatic mode.

### Predicted paths

Open **Predicted paths** above the map button or use **Settings**. The three layers work independently in the scene and on the map. All three start off. The browser remembers your choices. Select the **Trajectory** camera for an overview.

- **Rocket forecast** draws a cyan dashed line from the current flight sample. It follows the current stick command or held attitude, automatic waypoints, wind, servo response and recovery settings. Changing a command updates the forecast even while paused. Long forecasts extend over several frames until touchdown or the ten-minute simulation limit.
- **Balloon paths** draws gold dashes and arrows along the next 15 seconds of each moving balloon’s path. The preview follows simulated drift as well as steady motion. A popped balloon’s path returns when you rewind before contact.
- **Lead points** shows a diamond for each balloon, matched by color and number. A solid **Lead** diamond estimates where that balloon will be when the rocket could cover the straight-line distance at its forecast speeds. The estimate stops at the first parachute opening or the end of the forecast. If the distance cannot be covered, a dashed **Near** diamond marks the balloon’s position at closest approach on the current path. The diamonds are visual guides only. Steering, turning losses and changes in speed can shift the estimate.

On both paths, circles mark positions 1 second (red), 2 seconds (yellow) and 3 seconds (green) ahead of the current frame. The markers move with the replay cursor and stop at the end of each forecast.

With both layers on, each rocket circle connects to the same second on each moving balloon’s path. The line shows the predicted 3D separation in meters. Smaller gaps produce brighter lines. Zooming and rotating the camera leave the values unchanged.

The scene and expanded map show the current distance to each visible balloon, even with paths hidden. **Closest in** estimates the time until the smallest gap on the available forecast, accounting for balloon motion. **At speed** divides the current distance by the rocket’s current speed, assuming straight travel at that speed to the balloon’s present position. A dash means that estimate is unavailable. Neither estimate guarantees contact.

The orange trail shows the flight so far. During replay the white dashed line shows what was recorded later. The cyan forecast uses the command at the cursor and ignores future pilot actions. Forecasts leave the log, flight events and contacts unchanged.

### Moving fin rows

Before launch, open **Fin positions**. Drag a slider, use the 1 mm arrows or enter a signed shift in millimetres and press Enter. Negative values move the entire row toward the nose, positive values toward the tail. Each readout shows the current mounting position from the nose. The reset arrow restores one row. **Reset all positions** restores all rows without changing the motor, hinge positions or control assignments.

The preview, mass distribution, aerodynamics and forecast use the same geometry. Travel is measured along the simulated body from the nose shoulder to the tail, across OpenRocket section boundaries. A swept tip can overhang the tail. A root already extending past an end can move inward and reset to its original position. Check the side view for overlap between rows, as the simulator does not check for mechanical interference. Fixed fins can also move. Moving a panel away from a matching trailing edge can unlink it.

**New flight** keeps the current shifts for another trial. Choosing another rocket clears them. Earlier flights keep their own layouts. **Flight log → Flight data** lists modified positions and the CSV records each row’s shift. The original OpenRocket file and library model stay unchanged.

### Assigning fin controls

Before launch, open **Guidance → Freeform Fin Sets**. With two freeform sets, **Split controls** enables both. On Nimbus XL and Astra X1 the first set uses fins 1 and 3 for yaw (A/D) and 2 and 4 for pitch (W/S). The second set uses all four fins for roll (Q/E). The two sets can move at the same time. To check the assignment, open the live fin readings and hold the keys on the launcher.

- **Auto** uses the mounting angles to combine the axes enabled on that set. All three start enabled. Commands that share a mixer share its travel limit.
- **By pair** assigns one command to each pair of opposite fins. Pitch and yaw move the hinges in opposite local directions. Roll moves them in the same local direction. **Reverse** flips the command and **Off** keeps that pair centered. Fins keep their original numbers after damage.
- **By fin** assigns commands individually on sets with an odd number of fins. The mounting angle still determines the direction of the force, so a custom assignment can produce motion on more than one axis.
- **Reset controls** restores automatic mixing on all three axes. It keeps the selected sets and hinge positions.

Each recording keeps its own assignments. Changing the motor keeps the current assignments. Choosing a different rocket starts with automatic mixing.

### Fin response

Under **Guidance → Servo model**, choose how the fins respond in Manual or Waypoints mode.

- **Rate limited** moves the fins at up to 180°/s by default. Change **Servo speed** to adjust the limit. The fin with the longest travel sets the unloaded rate for a mixed command. A loaded blade can lag independently.
- **Rate + delay** also delays each command by the selected time, initially 50 ms. The delay changes in 10 ms steps. **Unloaded travel** shows the time between opposite fin limits, excluding the delay.
- **Instant** applies commands immediately. It reports the hinge moment with no servo torque limit or simulated transit speed.

In **Guidance → Freeform Fin Sets**, position each selected row’s hinge with the slider or type a percentage. The red axis runs across the fins before launch. Its position ranges from 0% at the front of the outline to 100% at the rear, with a default of 47%. The same axis determines 3D rotation, ground contact and, from physics v16, motion of the point where the air load acts.

R7 approximates each movable panel as a thin surface with uniform pressure. The resultant acts at the area centroid. Moving the pivot changes the force arm and the local velocity of the deflecting surface. This affects local pressure, stall and bending, and the steering moment on the vehicle. A different pivot alone need not change the force at the same static angle in uniform flow. The signed hinge moment includes steering and passive crossflow. The solver counts each external force once.

**Stall torque** defaults to an illustrative 1 N·m per servo. Rate limited and Rate + delay use the previous sample’s moment to reduce the speed of each blade linearly under opposing load. At or above 100% opposing demand the actuator holds its position. An assisting load allows travel up to the configured speed. The estimate omits backdriving, linkage geometry, inertia, current draw, heating and the movement of the real center of pressure with incidence.

In **Manual → Fins**, hold W/S, A/D or Q/E to test pitch, yaw or roll before launch, even while aiming the launcher with the arrow keys. Once launched, the arrows control pitch and yaw. Rail and tube launches center the fins until guide exit. Free and air launches retain the current servo position. **Flight log → Flight data** compares requested and applied controls at each sample.

After guide exit, **Roll** shows bank angle and **Rate** shows the current signed spin in degrees per second. A positive rate means clockwise rotation viewed from the tail. Release Q or E and watch the rate as the roll control returns to 0%. Use slow playback to see the remaining rotation after the fins center.

### Launch height and direction

Set **Launch angle** from 0° (horizontal) through 90° (vertical) and **Azimuth** clockwise from 0° to 360°. Use the sliders, enter degrees, or use the arrow keys before launch. The stand shows **EL** on both pivot dials and **AZ** on the rotating deck. The arrows beside them follow the mount and hide while dragging the camera. Zoom in with **Close-up** to inspect the scales. The external camera keeps its bearing while the launcher turns. The onboard cameras turn with the vehicle.

The rail and tube guide the rocket until its tail travels the selected length. From v13, wind across an open rail contributes to drag while the guide constrains the motion to the launch axis. A tube screens the vehicle from the wind until exit. Free launch uses a stand without a guide. For an air launch choose an initial height above the field and an initial ground speed directed along the rocket’s axis. Altitude and range are measured at the tail. From v14, velocity describes the center of mass. **Flight log → Flight data** also shows its height above the field. New recordings start at the physical height of the mount or air release. Earlier recordings retain their original height reference and equations.

**Field elevation** in Launch point or Field & wind is the height of the field above sea level. It defaults to 0 m. Enter it manually. Air density uses field elevation plus flight altitude. Turn off **Ground surface** to allow flight below zero without a touchdown event. Gravity and drag remain active. Density is held constant below −1,000 m above sea level and the simulation ends at 600 seconds.

### Place names

R7 displays the nearest listed town or city within 25 km of the launch point. Locations with no nearby match retain their coordinates. The name is a reference, and the terrain is simulated. No coordinates are sent to a geocoding service.

The local index is derived from [GeoNames](https://www.geonames.org/) [cities5000](https://download.geonames.org/export/dump/cities5000.zip) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The generator removes city sections and former settlements, rounds town centers to four decimal places, sorts by latitude and compresses the result. Run `node scripts/places.mjs /path/to/cities5000.zip` to rebuild `public/places.gz` from a downloaded archive.

## Checking a flight

The translucent telemetry strip shows current altitude, speed, G-load and horizontal range. **Peak** (▲ on small screens) includes every sample from launch through the selected time, even during fast playback. Rewinding also rewinds the peaks. The white arcs follow current values and orange marks hold the peaks. Each scale expands as needed. Hover over a dial to see its range. **Apogee** tracks the highest altitude so far and shows the time of that sample once descent begins. The globe shows a miniature rocket against a fixed horizon and north marker. The orange fin makes roll visible as the model turns. Orbiting the main camera leaves the globe unchanged.

The timeline and **Flight log → Overview** plot altitude (blue), ground speed (green) and G-load (orange) together. All three share the same time axis. Each curve normally runs from zero to its own peak over the entire recording, including later samples during replay. If the altitude curve goes below zero, all visible curves use a shared zero line and each is scaled to its own maximum absolute value. Equal heights on the chart mean equal fractions of the respective peaks. Hover to compare exact values at one instant, or drag to select a sample. Select a name in the legend to hide or restore its curve. At least one curve stays visible.

Expand **Impulse** under **Motor** to check the selected curve, loaded mass, propellant and burnout mass. When a design specifies a motor, R7 also checks the manufacturer and dimensions supplied by the design. A mismatch is flagged in setup. Imported models that predate this check may have only a designation.

In **Flight log**, choose a metric and select **Jump to peak**. The readout follows the selected sample. **Flight data** also shows maxima for the entire recording. **Speed** is the magnitude of the ground-relative velocity, including vertical motion. **Airspeed** is relative to the surrounding air. The launch tube shields the vehicle from wind until exit.

The integrator uses the area under the piecewise linear thrust curve. The mean force for each interval is the change in impulse divided by elapsed time. Intervals last 0.01 s. From v13, touchdown can end the last interval early. A short peak on the original curve can exceed all interval means. R7 interpolates explicit mass and center-of-mass samples from an embedded motor profile when available. Otherwise it estimates propellant use from delivered impulse and places the motor’s center halfway along its length. New designs use the motor mount position and overhang when supplied. The solver uses the logarithmic mean mass during each interval. Earlier recordings retain their original integration rules.

| CSV field | Meaning |
| --- | --- |
| `thrust_N` | Mean thrust during the preceding interval. For total delivered impulse, use the last `impulse_N_s` value. |
| `curve_thrust_N` | Instantaneous curve value at the sample time or at touchdown for a shortened interval. A peak between samples appears in the motor details. |
| `impulse_N_s` | Cumulative impulse through the sample |
| `motor_total_impulse_N_s` | Integral over the entire motor curve, even for a partial flight |
| `mass_kg` and `load_mass_kg` | Mass at the end of the interval and effective mass used for acceleration |
| `site_altitude_m`, `altitude_asl_m`, `ground_enabled` | Field elevation, tail height above sea level and whether the field surface is present |
| `cg_from_nose_m` | Center of mass in meters aft of the nose. The new dynamics fields are empty on pre-v6 recordings. |
| `inertia_<axis>_kg_m2`, `torque_<axis>_N_m` | Diagonal inertia and net moment about the center of mass for pitch, yaw and roll. |
| `body_<axis>_rate_rad_s`, `body_<axis>_accel_rad_s2` | Simulated body rates and accelerations in radians per second and radians per second squared. |
| `static_pressure_Pa` | Static pressure at the selected sample. Earlier recordings omit unavailable reference values. |
| `cg_right_m`, `cg_down_m` | Signed transverse center of mass in the banked body frame. These and the next three rows are present from v10. |
| `inertia_pitch_yaw_kg_m2`, `inertia_pitch_roll_kg_m2`, `inertia_yaw_roll_kg_m2` | Signed off-diagonal entries of the symmetric inertia matrix. |
| `air_temperature_K`, `air_density_kg_m3`, `sound_speed_m_s` | Dry-air conditions at the sample altitude. |
| `mach`, `dynamic_pressure_Pa`, `drag_factor` | Airspeed divided by the local speed of sound, dynamic pressure and drag multiplier at this sample. |
| `rotation_speed_deg_s`, `roll_rate_deg_s` | Angular speed of the recorded pose and signed roll rate, in degrees per second. Both are empty for the first sample. |
| `roll_accel_deg_s2` | Change in roll rate per second, in degrees per second squared. Empty for the first two samples. |
| `site_latitude_deg` and `site_longitude_deg` | Launch coordinates in signed decimal degrees. For older recordings these are derived from the original field offsets relative to the default coordinates. |
| `speed_m_s` and `airspeed_m_s` | Ground-relative and air-relative speed |
| `specific_g`, `axial_g`, `lateral_g` | Total accelerometer reading, signed axial component and transverse magnitude. Axes use the direction at the start of the interval. The `direction_*` columns record the end of the interval. |
| `servo_model`, `servo_speed_deg_s`, `command_delay_ms` | Response mode, travel speed (empty for Instant) and active command delay |
| `servo_stall_torque_N_m` | Configured per-servo torque limit, blank for Instant and recordings before v16. |
| `<fin> hinge position [%]`, `<fin> hinge moment [N·m]`, `<fin> servo demand [%]` | Pivot from front to rear, signed hinge moment and its magnitude relative to the servo rating. The last loaded sample is retained at detachment. |
| `<fin> wake pressure ratio` | Fraction of local dynamic pressure remaining after upstream wake losses. A value of 0.95 corresponds to **Wake −5%** in the simulator. |
| `<set> shift [mm]` | Signed displacement from the original model, positive toward the tail. Zero for unchanged rows. |
| `<fin> wake angle [deg]` | Signed change in local flow angle caused by upstream fins. In undisturbed flow the ratio is 1 and the angle change is 0. Both fields are blank before v18, before free flight and after fin loss. |
| `pitch_requested`, `yaw_requested`, `roll_requested` | Mixed commands as fractions of the configured limit, from −1 to 1 |
| `pitch`, `yaw`, `roll` | Mixed reference after delay and the unloaded rate limit. The individual fin angle columns include the effect of load. |
| `canopy_load_N`, `drogue_torn`, `main_torn` | Mean canopy tension in the interval and persistent tear flags. Flow and tear fields are empty before physics v7. |
| `<fin> stalled`, `<fin> detached`, `<fin> efficiency` | Per-blade state and remaining effectiveness from 0 to 1 at the end of the interval |
| `manual_mode` and `angle_step_arcmin` | Manual mode (fins or angle) and selected angular step in arcminutes |
| `target_pitch_deg`, `target_heading_deg`, `target_roll_deg` | Requested attitude in Angle hold. A vertical target has a blank heading. |
| `physics_version`, `simulate_fin_loss`, `trailing_edge_enabled` | Recorded physics version and active loss and flap settings. Unavailable settings are blank. |
| `contact_time_s` | Estimated time of first ground contact from v13. The recorder keeps `time_s` on the 100 Hz grid. |
| `<fin> root moment [N·m]`, `<fin> root limit [N·m]` | Signed bending moment and estimated limit during overload. A blank means no overload was recorded. |
| `crossflow_x_N`, `crossflow_y_N`, `crossflow_z_N` | Passive fin force in world coordinates, separate from the steering force in `fin_x_N`, `fin_y_N` and `fin_z_N`. Available from v13. |
| `center_of_mass_east_m`, `center_of_mass_altitude_m`, `center_of_mass_south_m` | Center of mass relative to the launch point horizontally and to the field vertically. Available from v14. |

## Reading loads

The first sample is a reference. The launcher supports the vehicle at 1 g. An air release starts at 0 g because no force interval has elapsed yet. This also applies to an air release with initial speed. The first calculated reading at 0.01 s includes the effects of drag and thrust over that interval.

The small **Max fin** and **Lateral** dials show the highest absolute steering force on any active fin and lateral g. Both retain their own peaks up to the replay cursor. For each axis the white bar and percentage show the applied command, including the projected tracking error of the remaining servos. The orange tick marks the requested command. **N/A** means no attached, selected fin can move in response to that axis. A neutral or stalled fin can still respond to a command. Select the dials to see each active fin’s signed normal force, angle, hinge moment and servo demand. Orange highlights the fins carrying the highest absolute load at that moment.

**Flight log → Fin loads** shows signed angles, estimated normal forces and each fin’s highest absolute force. Select the peak or its timestamp to inspect that sample. **View in simulator** moves the replay cursor there. The charts use recorded samples at 0.01 s intervals, independently of playback speed. The final sample stays on that grid for seeking. Its time readout uses the estimated instant of first contact. From v15, the event log and CSV place ignition and air release at time zero. A return to the base after moving up the guide is recorded as **Guide rollback**.

**Flight log → Events** records flow separation and recovery. From physics v13, this covers every blade, including fixed stabilizers and unselected sets. A control selection only determines which blades can be commanded. With neutral controls, **Unguided** and **Manual** have the same passive aerodynamics. Earlier versions only checked active fins for stall. The local flow angle depends on wind, airframe motion, rotation and the achieved deflection. In the simulation, separation starts at 22° and clears below 16°. A stalled blade produces less lateral force and more drag. The pad, guide and zero-Cd reference model bypass these effects.

From v18, **Wake** in the live panel and **Flight log → Fin loads** shows the estimated change in dynamic pressure (%) and flow angle (°) at each affected fin. R7 follows the airflow from nose to tail using the physical locations of the rows. The effect depends on the actual deflection and stall of each upstream blade, distance between rows, overlap, wind and rotation. A blade can encounter a wake without stalling. Even a centered or fixed blade can carry a load from the change in flow direction.

The model estimates the mean wake during each interval of forward flow. It does not track individual vortices, turbulent fluctuations or a wake persisting after a blade detaches. A matched trailing edge and its fixed panel do not cast a wake on each other.

Since physics v8, the simulator checks bending separately at each active freeform fin root using the local air load and distance from the root to the blade centroid. The pitch and yaw commands reverse between fore and aft fins, while roll acts in the same direction. The center of mass at launch fixes this assignment for the entire flight. Small rounding errors in the imported outline are allowed when identifying the root endpoints.

In new flights, **Guidance → Simulate fin loss** starts on for all models and motors. From v13 this check covers all freeform fins, even in **Unguided** mode. Other fixed fin types can stall but have no breakage model. Turning it off keeps overload warnings, stall, drag and event logging. Losing an opposing pair can disable one axis. The live **Fins** panel and the **Applied** column in **Flight data** show which axes still have a responsive hinge at the end of the sample. **Fin loads** keeps the last load from the interval in which a fin separated.

From v12, R7 looks for a narrow movable panel that follows the trailing edge of a larger fixed panel. The panels must have the same blade count, matching angles and nearly equal spans. R7 checks the gap at five points along the span and skips ambiguous matches. Select only the rear set under **Guidance** to see **Model as trailing edge**. Turn it off to compare the same flight with the rear panel acting independently. With both sets selected, R7 moves both independently.

This is an approximation for the simulator. R7 estimates the effective steering area as the geometric mean of the movable area and the combined area. The fixed panel carries the additional load at its own center. **Fin loads** shows the moving blades and **Component loads** includes the fixed panel. A stalled or detached blade reduces or removes its contribution on both panels. Each freeform blade uses its own outline for the estimated breaking limit. A damaged fixed panel also loses its share of the trailing-edge response from v13.

During overload, **Flight log → Fin loads** shows the estimated root moment and its limit in N·m. This includes local airflow even when the steering force is zero. Each 0.01 s interval adds the fractional excess over the limit times its duration. Unloading to or below the limit or reversing the load clears the accumulated excess. With fin loss enabled, detachment occurs when this integral reaches 0.01 s. In this model a sustained 25% excess takes four intervals, while a 100% excess takes one. The next interval excludes the lost blade’s mass, drag and control force. The other blades keep their original indices and can produce an unbalanced moment. The load at the instant of loss remains in the log.

Since physics v9, steering and passive stability depend on the orientation of the blades that still carry load. The simulator combines their forces before applying the turn limit. Losing a pair can leave one axis unstable, even after the controls return to neutral. Uneven losses can also produce roll in a crosswind. Near stall, effectiveness changes progressively and the drag increase depends on the flow across each blade.

From v14, the flight log and CSV mark **Apogee** at the highest recorded tail position once descent is detected. A later climb above this peak replaces the earlier maximum. Automatic recovery waits for descent and burnout. If the vehicle is already descending at burnout, the apogee trigger fires then. Manual and timer triggers remain independent.

A parachute takes 0.4 s to fill. From v13 the displayed canopy follows the recorded drag direction while under tension. **Flight log → Flight data → Canopy load** shows the modeled tension, including the last loaded interval if the canopy tears. A torn canopy stops slowing the vehicle and cannot reopen. After a drogue tears, the main is still available. Deploying the main retires the drogue.

Flow, strength and transient response parameters are illustrative. The files supply no measured lift curves or attachment and fabric ratings. The simulation assumes 12 N·m per meter of fin root and breaking loads of 140 N per meter of main diameter and 280 N per meter of drogue diameter. Recordings from v2 through v18 keep their original behavior, including the warning-only default for imports in v11. Choose **New flight** to use v19 with the selected model and motor.

- **G-load** is the magnitude of velocity change per second minus the gravity vector, divided by 9.80665 m/s². The stationary pad reads 1 g and drag-free, unpowered flight reads 0 g. **Axial** is signed along the thrust axis at the start of the interval, positive toward the nose. **Lateral** is the magnitude perpendicular to that axis. A tilted guide can register lateral support before a turn.
- **Normal** estimates the steering force perpendicular to each fin, signed in its local direction. Each blade contributes according to its area, mounting angle, mixed deflection and remaining effectiveness. An opposite pair can act along only one transverse axis. Neutral fins can still carry attachment loads.
- **Hinge** shows the signed aerodynamic moment in N·m. Positive moments tend to increase the displayed fin angle. **Servo** shows the magnitude of this moment as a percentage of the configured stall torque. The reading can exceed 100%. Root bending and hinge torque act about different axes.
- **Local g** estimates the load at the center of mass of each assembly. It includes angular acceleration and centripetal acceleration. The summary above the table gives the load at the vehicle’s center of mass. Opposing blade loads can cancel in the assembly reading. Through v13, all parts show the same **Body g**.
- **Attachment force** is the magnitude of the estimated load an assembly transfers after accounting for direct forces. The calculation uses the same thrust axis, mean mass and canopy opening as the integrator. Each fin set carries its own share of the steering and passive aerodynamic forces based on its working blades. Drag is shared by fin area and exposed body length. CSV export includes the component loads, estimated attachment forces, signed per-fin angles and normal forces, axial g, lateral g and the maximum absolute fin force at each sample.

In **Flight log → Component loads**, select a peak to move the cursor to the first time that component reached its highest estimated attachment force. Peaks cover the whole recording, including the initial support load on the launcher. The component numbers match the CSV columns.

When fin sets share a name, R7 adds numbers to distinguish them in setup, live readings, the flight log and CSV. All modeled canopy drag goes to the first parachute component. If a design has no such component, canopy drag still affects the flight without a separate attachment reading.

### Wind

**Field & wind** and **Launch point** start with steady wind. **Speed at 1 km** sets the speed 1,000 m above the field. Between field level and that height the mean speed changes linearly. Outside that range it stays at the nearest endpoint. **Gust strength** adds smooth, repeatable variation with position and simulated time. The wind direction stays fixed and the speed cannot go below zero. **Restore steady wind** clears both options while preserving the field speed and bearing.

The wind readout and **Flight data → Local wind** show the ambient speed at the selected sample. The windsock shows the field setting. A launch tube still blocks wind until exit. The flight, forecast and replay all use the same simulated wind field. The gusts are illustrative. They do not model resolved turbulence or reflect local weather measurements.

### Air and altitude

In **Flight log → Flight data**, select **Mach** to compare airspeed with the local speed of sound. A dashed line marks Mach 1 when it falls within the chart range. **Pressure** displays static pressure in hPa. The readings also include temperature, density, dynamic pressure in Pa and the multiplier applied to the airframe’s low-speed drag coefficient.

Physics v10 uses a single dry-air profile for flight and telemetry. Pressure and temperature follow the lower layers of the [U.S. Standard Atmosphere, 1976](https://ntrs.nasa.gov/citations/19770009539) from −1,000 through 20,000 m above sea level. The simulator holds conditions fixed below the lower boundary and extrapolates the last isothermal layer above the upper boundary. It derives density from pressure and temperature and the [local speed of sound](https://www.grc.nasa.gov/www/k-12/VirtualAero/BottleRocket/airplane/sound.html) from temperature. Flights before v10 retain their exponential density calculation.

A smooth, illustrative [wave drag](https://ntrs.nasa.gov/citations/20230002822) contribution raises the airframe drag coefficient through the transonic region and diminishes at higher Mach numbers. A separate smooth curve adjusts the response of fins to compressible flow. These curves are generic because the model files lack measured Mach sweeps. The canopy uses its own drag area. At each step the integrator samples the air at the beginning of the interval and solves drag implicitly with the updated air-relative speed. The log reports air conditions at the cursor, while forces describe the preceding interval.

The CSV includes the intact reference coefficient (`reference_cd`) and its source (`reference_cd_source`). The `drag_factor` column describes conditions at the sample. The `interval_drag_factor` column is the multiplier used for the preceding interval. The solver reports the resulting airframe coefficient, including the effects of stall and fin loss, in `interval_airframe_cd`. Canopy drag is separate. The field setting is `wind_speed_m_s`, with `local_wind_speed_m_s` sampled along the path. The `rotation_substeps` column counts internal attitude updates.

### Rotational dynamics

Since physics v6, each frame carries angular velocity. During each 0.01 s interval, the simulator uses the same mean mass for rotation and translation. It estimates the center of mass and inertia from the components and the remaining motor mass. The dry masses are scaled to the specified dry mass. The approximation uses thin body tubes, a conical nose shell, uniform fin planforms, cylindrical internal parts and an aft cylindrical motor. The parallel-axis theorem accounts for each component’s distance from the common center of mass. Recordings through v9 average pitch and yaw inertia around the long axis.

From v10, **CG offset** shows the distance from the body axis in millimeters. **Rotational dynamics** shows the direction, axial position and 3×3 inertia tensor. Each surviving blade contributes at its original angle, including the covariance of its outline. Losing a blade shifts the center of mass and changes the force arms on the next interval. Losing an opposite pair may leave the center on the axis while changing pitch and yaw inertia by different amounts. The sampled tensor uses the mean mass for that interval. Blade masses are fixed in their neutral geometry.

From v14 the solver advances the center of mass and rotates the airframe around it. It reconstructs the tail position after each rotation. The mass distribution is held fixed during each interval. Changes from propellant use or blade loss shift the center relative to the body at interval boundaries without moving the shell instantaneously.

The same force at each blade centroid contributes to both translation and rotation from v14. An aft control can initially push the tail opposite to the commanded nose motion. Through v13 the solver applied a separate steering couple. From v13, crossflow on the surviving fins changes the flight path as well as the attitude. The solver uses the same fin projections for lateral force and restoring moment. An implicit transverse step limits numerical overshoot on light models. The model also includes drag at the drag-area centroid and canopy tension at the nose. Uniform gravity acts through the center of mass. When the mass center moves off the motor axis, thrust produces a moment. Aerodynamic slopes and damping are illustrative. A launcher locks the attitude until release.

The rotational step solves Euler’s rigid-body equations with gyroscopic coupling among pitch, yaw and roll. The symmetric case uses a reduced solve. Damping and the change in restoring moment are handled implicitly. Propellant leaves with its local spin. From v14, the nose and bank advance together using the same midpoint angular rates as the gyroscopic calculation. This preserves angular momentum in the torque-free, constant-inertia case below the rate limits. Version 15 solves for corrections to the angular rates to reduce numerical errors when the principal moments of inertia differ greatly. The new direction sets the thrust axis for the next step. Rotation continues after the controls center. Recordings through v18 retain the legacy rate limits. These can appear as reactions in the reported net torque.

From v19 the solver subdivides fast rotations and transports the orientation between substeps. It no longer clips pitch and yaw at 180°/s or roll at five revolutions per second. The air sample, steering command, mass distribution and fin state stay fixed over the recorder interval. Each rotation substep projects the sampled flow and drag onto the updated axes. The reported torque averages the applied and damping moments across the substeps. If the solver cannot resolve the motion within its computation budget, the run stops with a **Rotation unresolved** event. The final row repeats the last valid state and marks the failed interval. A midpoint turn also replaces the old 90°/s steering limit while preserving air-relative speed during that part of the update. Servo travel and load limits remain active.

From v17 the simulator uses the same passive air response for roll damping and lateral flow across the fins. It integrates the squared distance to the roll axis over the surviving fin outlines, including the mass center offset and reduced effectiveness during stall. The rate of decay depends on airspeed, density, fin geometry, body drag and axial inertia. The estimate has no measured spin-down data for individual models.

**Flight log → Flight data → Rotational dynamics** shows the center of mass, net torque, inertia, final angular velocity and mean angular acceleration for each interval. Positive pitch moves the nose down, positive yaw moves it right and positive roll is clockwise from the tail. Recordings made with versions 2 through 5 still run their original equations. Start a new flight to use the new model.

### Flex and flow in the flight log

**Flex** follows the selected flight and the chart cursor. Drag the slider or play at quarter speed to see a side view of the recorded layout. The dashed line marks the straight body. Teal shows bending in the pitch plane and orange shows the surviving fins. Relative lateral loading excites a damped bending mode. A second oscillator illustrates fin flutter near the recording’s peak dynamic pressure. The motion is exaggerated and normalized within that recording. The percentages are display values and cannot establish material strain, flutter onset or a failure limit.

**Flow** opens a small two-dimensional wind tunnel. Select a time on the chart. **Flight angle** projects the recorded air-relative direction onto the pitch plane. It defaults to axial flow on the launcher and when the projected speed vanishes. **Axial** faces the nose into the flow. Both use the recorded side silhouette, including the nose profile, shifted rows, deflected blades and fin loss. The outline is scaled uniformly to fit the channel. Overlapping surfaces merge, and details smaller than a grid cell may disappear. **Cylinder** switches to a reference wake.

The tunnel uses a 152 × 56 lattice Boltzmann grid (D2Q9), solid bounce-back boundaries, periodic top and bottom edges and a fixed inlet speed after a short startup pulse. **Speed** is relative to the inlet. **Pressure** is the lattice pressure difference from the inlet, shown qualitatively. **Vorticity** shows local rotation. A changed grid silhouette restarts the channel. Switching the displayed variable preserves its state. Pause, step and reset affect only the tunnel. The browser runs the solver in a worker, pauses animation outside the viewport and releases it on leaving Flow.

The model is a flat obstacle in a low-speed channel. It omits 3D flow, shock waves and actual flight speed. It does not produce calibrated pressures or forces. The separate fin readings below the channel show the dynamic pressure fraction at each fin from the flight’s existing wake model. Neither Flex nor Flow changes steering, damage or the trajectory.

### Recorded rotation

**Rotation** shows the mean angular speed including roll. From v19 it sums the rotation over each internal substep so that a complete turn between recorded samples remains visible. Older recordings use the shortest change in orientation between consecutive poses. **Roll rate** uses the signed change in accumulated roll, positive clockwise as seen from the tail. Its peak retains the sign of the largest magnitude. **Flight data** also shows roll acceleration, calculated from the last two interval rates using the time between their midpoints.

Each reading appears at the end of the most recent interval. A dash indicates insufficient samples. These measured rates cover an interval. The simulated body rates in Rotational dynamics describe its endpoint and can differ during rapid changes.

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

This is a simplified single-vehicle, single-motor simulation. It interpolates motor impulse, estimates propellant consumption, integrates gravity and air-relative drag, and approximates fin steering and canopy opening. Rocket geometry, air density and mass affect the flight. Unspecified component masses are estimated. Apart from individual control fins and canopy loss, assemblies and stages stay together. Detached parts have no separate trajectories. The renderer simplifies tube profiles. Balloons pop in a burst of confetti on contact. Detection uses the swept rocket body and a simplified envelope, burner and basket. It omits fin tips, fabric ridges and thin ropes. Contact is a visual game event and leaves the recorded motion of the rocket unchanged.

The simulation omits resolved shock waves, heating, structural flex, turbulence, staging and impact dynamics. Attachment forces are estimates and exclude bending and vibration. From v13, the solver locates touchdown within the last interval and stops thrust, mass change, parachute inflation and load accumulation at contact. Version 13 checks the tail. From v14, the solver checks the body, nose and surviving fin outlines against the flat field. It ignores cosmetic nozzle details, fin thickness and bevels. The tail can still be above ground at touchdown. In v15, close to the ground, the solver divides each free flight interval into eight parts to find the first detected contact, then refines its time by bisection. A very brief grazing contact between probes can still be missed. The touchdown sample and vertical speed indicator retain the approach velocity. Flight duration is capped at ten simulated minutes. Export a CSV for a permanent record. Do not use these predictions to validate a real flight.

## GitHub Pages

The production URL is [https://r7.defencore.com/](https://r7.defencore.com/). The site uses relative asset URLs and needs no server-side routes. Local flights and imported models stay in browser storage on the origin where they were created.

### Repository setup

1. In [Settings → Pages](https://github.com/defencore/r7/settings/pages), choose **GitHub Actions** as the publishing source.
2. Save `r7.defencore.com` as the **Custom domain**. GitHub manages the domain in Pages settings for Actions deployments.
3. Verify that the DNS record for `r7` is a CNAME pointing to `defencore.github.io`. Enable **Enforce HTTPS** once the certificate is available.

### Release checks

Run `npm ci`, `npm test` and `npm run build` with Node 24. For a local browser check, start `npm run preview -- --host 127.0.0.1 --port 4174 --strictPort` and run `R7_URL=http://127.0.0.1:4174/ node scripts/preview.mjs` in another terminal.

The [Pages workflow](.github/workflows/pages.yml) runs on pushes to `main` or a manual dispatch. It publishes only `dist/` after tests and the production build pass. The build includes the logo, the local place index and downloads for the bundled examples from `public/`. The ignore rules cover personal .ork, .eng, .rse and .csv files regardless of case, except for the bundled examples. Keep local credentials outside the repository. Run `git diff --cached --name-status` to review the index and `git ls-files -ci --exclude-standard` to detect ignored paths already tracked by Git. When adding a bundled example, regenerate its file and include it in the exceptions in `.gitignore`.
