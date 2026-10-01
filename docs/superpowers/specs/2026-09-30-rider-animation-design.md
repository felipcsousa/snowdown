# Rider animation refinement

Approved direction: keep the baked clip library and the procedural physics layer.

The physics layer must clear its spring state and input history on reset and
establish a baseline when riding resumes. IK must preserve reachable boot
positions and orientations when the pelvis moves. Authored grabs, falls and
recovery poses must retain ownership of their contacts.

Walking blends continuously from standing and uses horizontal travel speed for
cadence, without random playback modulation. The baked walk should place feet
under the hips, transfer weight to the support foot and roll each boot through
stance and swing. Falls should accelerate into impact and settle before getting
up; recovery should join the snow shake smoothly. Grabs release toward the
landing posture when the snow approaches.

Validation: regression tests for reset, reactivation, pose ownership, boot IK,
walking and state transitions; full tests, lint and production build; browser
inspection of representative poses and live gameplay. Rebuild the distributed
GLB with the existing Blender generator and preserve its clip names.
