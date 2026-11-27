# Flipside study (REA method)

Target: Nitrome's *Flipside*, the Poki HTML5 build
(`gdn.poki.com/.../8e6679c2-e37d-4740-982d-19c3748d6cf9`). That build is a
Flash SWF (`assets/flipside_sdk.swf`, 1,062,861 bytes, `CWS` v9) that runs
in a JavaScript AVM runtime (`js/Nitrome.js`).

Method: we followed the REA skill's evidence rules. Every finding below is
labelled as an observation, an inference, or an unknown. The REA CLI itself
(`npx rea-agents`) was not run because the local permission reviewer blocked
an unpinned package. REA's JavaScript lane would only have reached the
runtime shim anyway, not the game logic. Instead we decompressed the SWF and
parsed its single `DoABC` tag's constant pools with
[`tools/abc_dump.py`](../tools/abc_dump.py) (copied into `tools/`).
That gave 2,760 strings, 110 ints, and 62 doubles. No art, audio, or code was
copied into Squeak Circuit.

## Observations (from the ABC constant pool)

| Area | Identifiers seen |
| --- | --- |
| Physics | A full Box2D port (`b2RevoluteJoint`, `b2PrismaticJoint`, `SetMotorSpeed`, `SetGravity`). The vehicle is `Car` with `wheel1`, `wheel2`, `axle`, `wheelSpin`, `playerTorque`, `playerMaxSpin`. |
| Wall grip | `playerDownforceCutoff`, `downforceDisabled`, `surfaceAtPoint`, `isInverted`, `forwardSpeed` |
| Speed readout | `LightTrail` with `positionList`, `pushPosition`, `setColor`, `red/green/blueMultiplier`. `Car` owns `lightTrail` and `lightTrail2`. There are `bikeNWheelLines` sprites. |
| Boosters | `AcceleratorBlock` with art for `acceleratorFloor1/2`, `acceleratorCeiling1/2`, `acceleratorLHWall1/2`, `acceleratorRHWall1/2`, plus `boostTime` |
| Camera | `Viewport` with `scrollTo`, `scrollX/Y`, `renderScene`. `Car.getExtrapolatedPosition` and `getNearbyCars`. |
| Hazards | `LaserEmitterBlock` with `activeTop/Right/Bottom/Left`. There is a `Trapdoor` with `startsOpen`, a `Catcher` with `carsLocked`, a `Catflap` with `holdingSpring`, and `Turnstile`, `RopeBridge`, `LiftBridge`. |
| Seesaw | `objects:Seesaw` with `plank`, `midair`, `jamReleaseCounter`, `resolveCounter` |
| Race flow | `threetwoone` / `three two one start` with `beep1`/`beep2` clips. Also `linearPosition`, `rank`, `Gate`, `firstGate`, `lap`, `maxLap`, `rubberbanding`, `finishFrameNumber`. |

## Inferences (labelled, not proven)

1. **The camera leads the vehicle.** `getExtrapolatedPosition` next to
   `getVelocity` suggests the viewport targets a point projected forward along
   velocity, not the car itself. The faster you go, the more track you see.
   This is an inference from names, and the coefficient is unknown.
2. **Speed shows as a trail plus spin, not a number.** Each car carries two
   colour-tinted light trails fed by `pushPosition`, so trail length grows
   with distance per frame. Wheel-line sprites show spin.
3. **Vertical routes depend on speed.** A downforce cutoff and `isInverted`
   mean grip on walls and ceilings exists only above a speed threshold.
   Accelerators on ceilings and walls reward riders who commit to the high
   route. Fall below the cutoff and you drop to the floor route.
4. **Hazards announce their state.** Lasers have per-side active flags and
   trapdoors have a starting state, so their state can be drawn before the
   player reaches them.
5. **Rank comes from a 1D progress value.** `linearPosition` with gates means
   rank compares projected track progress, not raw x.

## Unknowns

Exact tuning constants are unknown. The doubles (0.98, 0.998, 2.8, 5.5, 200,
250 and others) cannot be tied to names without method bodies. Seesaw tipping
rules beyond `midair`/`jamReleaseCounter` are unknown. We did not do runtime
tracing.

## What Squeak Circuit takes from it (original implementation)

| Flipside lesson | Squeak Circuit design |
| --- | --- |
| Look-ahead camera (inference 1) | Each split view targets `ball + velocity * 0.55s`, clamped, with the ball held at about 28% from the left. At top speed the player sees about 70% of the view ahead. |
| Trail plus spin speed readout (2) | A per-player ball trail that lengthens with speed, a shell glint that rotates with spin, a hamster run cycle tied to speed, and speed streaks past a threshold. The HUD speed bar marks the speed each upcoming feature needs. |
| Speed-gated vertical routes (3) | The Tube Tangle loop works only above a momentum threshold, else you slide back down a catflap to the low route. The Squeak Saw launch reaches the shelf only with enough speed. The FINAL SQUEAK ramp clears the door only with enough speed. |
| Hazards announce their state (4) | Every fork has a sign about 1.5 views early with the key to hold and the speed needed. A warning chip at the view's right edge counts down the distance. The seesaw shows its tip timer as a draining bar on the plank, readable from both views. |
| 1D progress for rank (5) | Each path point stores race progress, so places come from progress and finish order from crossing the door line. |
