# A room capture is a set of posed images, recorded but not interpreted by the phone

**Accepted · 2026-12-21** · recording, sending to Desktop and viewing are implemented as a trial (debug builds only); in Desktop the AI can look at a room and propose its finishes and furniture; showing accepted finishes in 3D is not implemented

To recover finishes, furniture and objects, the Survey app will let the user film a room that is already drawn. It keeps a **room capture**: sharp still images, each with the camera's position and orientation given by the phone's motion tracking (ARCore, Android first), so no LiDAR is required. The app only records; the AI in skAItch draws on the capture on request. Typed cotes remain the only source of geometry.

AI models will improve, and a collection of located images of a room keeps its value whatever today's models make of it. The capture is therefore kept independent of any model.

## Recording

- **Original data is kept**: image, pose, camera optics, time, and depth when the device provides it. Depth is never required. Labels such as "shows wall P2–P3" are derived and can be recomputed.
- **Alignment by two corners**: before filming, the user aims at two corners of the room, on the floor or, where furniture hides it, on the ceiling; the surveyed ceiling height then gives the floor point. Aiming at the first one again at the end is optional and measures drift. The aimed points are stored with the corners they refer to, and the alignment is derived from them, so correcting a cote does not require filming again. A corner is identified by the walls meeting there: polygon indexes shift when a corner is added or removed.
- **Sessions**: resuming a capture starts a new tracking session with its own two corners. A capture holds one or more sessions; filming the room afresh replaces them all.
- **Tiles**: walls, floor and ceiling are covered by tiles that fill as sharp, close enough images are taken. Finishing is never blocked; a tile left empty is recorded as not seen, so the AI does not guess.
- **Privacy**: no sound, full video, GPS position or device information. The app reminds the user to avoid people and documents, and images can be deleted before sending.

Devices without ARCore do not offer the function; photos by surface (ADR 0010) remain available.

## Use in skAItch

- The AI reads a limited number of images for a given surface or object. Because a capture shows far more of a home than a chosen photo, the user consents **once per project** before images go to the AI provider. Consent is asked again if the provider changes and can be withdrawn. This departs from ADR 0017, where survey photos need no extra permission.
- The AI proposes; what the user accepts goes to the **model**, not to the survey. ADR 0017 still holds: the AI never edits the survey. It also avoids losing accepted results when the phone sends a new revision.
- Accepted finishes are attached to the surveyed wall face, floor or ceiling, not to the BIM wall: linked faces produce a single wall with a different finish on each side. A new reconstruction keeps them, and reports those whose surface no longer exists.
- A surface has one main finish and optional rectangular finish zones. An image of the surface is kept as evidence.
- For finishes and units in a row along a wall, the AI asks for one surface at a time and receives a single view of it, seen straight on from inside the room and assembled from the photos that show each part best, with a ruler in metres. Joints between photos are placed where the two show the same thing; photos are never shifted to fit, since that would falsify the sizes read on the view. Parts never filmed are hatched. One original photo can be asked for.
- For the content of the room, the cotes give the frame and an approximate place is enough. The AI first receives an overview: the plan with where the photos were taken from, and about twenty numbered photos. It then draws the rectangle around an object on one or more photos; it never converts coordinates. skAItch fits an upright box that fills those rectangles, using the walls the object touches and the usual size of the catalogue model where the photos leave a value open, and says which values stay estimated. The room's furniture is drawn back on the photos, so that the AI can check and correct it. In the first trial on a real kitchen, positions were within a few centimetres when the foot of the object was visible, and about 10 cm at worst.
- An object placed from photos may run through an opening, as a worktop does, but one that stands entirely in another room is refused.
- Consent covers whole photos and what they show of the next rooms; those given under the earlier wording are asked again. It is kept on the computer, by project and by recipient, and never in the project file, which may be given to someone else. An assistant connected through MCP is a recipient of its own, since skAItch does not know where it sends what it reads. An image is sent with the request that follows, and again only while the AI reads the project before answering. It is left out of the chat history and of any other request, and never go to the separate floor plan reading model (ADR 0022).
- Everything goes through the chat or MCP, with the same validation as any other change of the model; the Survey tab only imports the survey. A request to create or apply changes the model directly; otherwise the AI leaves proposals that the user accepts or refuses in the conversation. Finishes are stored on the storey, beside the survey. The image kept as evidence is never returned by a model query.
- Furniture becomes the closest catalogue model at the observed dimensions, otherwise a plain named volume. The AI is told not to propose again what the room already contains; skAItch does not check it.
- Along a wall, furniture is measured on a view taken at the depth of its fronts, not on the wall: seen on the wall plane, a 0.60 m oven column looks 0.90 m wide. The AI says where a piece is on that view, and skAItch computes its place from the room as it stands in the model, so the AI never converts coordinates.
- Views to scale come before rectangles on photos, which are kept for lamps, chairs and what else those views do not show. The room is also seen from above at the height of the worktops, going on 1 m behind openings: in a real kitchen this gave the outline of a peninsula that photos had placed wrongly without any warning.
- skAItch checks what the AI placed rather than trusting its instructions: it draws the units back on the view to scale, measures the upright lines of the pictures and says which side of a unit falls on none, marks the borders between photos, leaves out a photo that contradicts the others (a lamp before the wall, a colour cast), points out the empty strip where a worktop stops short, a worktop that nothing holds and a hood without a hob, and reports pieces in the same space, rows of equal units, and a hood that is not above its hob.
- A piece sent again under the same name, on the same wall for wall units, is corrected in the model, not created twice. A created piece is ordinary furniture of the model: rebuilding the storey leaves it alone. It can hang above the floor, as wall cabinets and hoods do.

## Considered Options

- Room geometry deduced from the capture: rejected; it cannot be assumed to meet the 1 cm resolution tolerance. The same captures would allow it later, as assumed geometry.
- Ordinary video with raw motion sensors: works on every phone, but the sensors alone drift too fast to locate the camera, which moves the difficulty into photogrammetry on the computer.
- Keeping the full video: much heavier and mostly redundant, since images are what the AI examines. An image discarded while filming is lost.
- A 3D reconstruction model such as LingBot-Map: needs an NVIDIA card, gives no reliable scale and does not name objects. It may later give the real shape of an object from the same photos.
- Photo sphere taken from one spot: familiar, but without movement there is little depth and each object is seen from one side.
- Automatic alignment: plain walls are poorly detected and a rectangular room fits two ways round. Alignment later in skAItch: errors would appear after leaving the site.
- Photographs projected onto the walls as textures: holes behind furniture and light frozen into the surface.
- Android and iOS together: two native plugins before the approach is proven. The recorded data stays platform-neutral for iOS.

## Consequences

- ADR 0007 keeps the native layer as a mere shell. This function needs a native plugin of our own and a native augmented reality view over the camera.
- The stability of the alignment without LiDAR has not been verified. It is the first milestone, tested on a real phone before the tiles are built, since wrong poses mean wrong labels.
- The survey format gains a new version.
- Later: iOS, and catalogue models generated by the AI from the images of unmatched objects.

The phone places each photo to a centimetre or two and about a degree, which showed as steps of up to 5 cm where two photos meet. Before a view is assembled, the photos are therefore put in agreement: the same details are found on several photos laid on the planes of the room, and each photo is moved as little as possible so that they coincide. The stored capture is not changed, nothing is stretched, and the cotes remain the reference. Views to scale also even out exposure and tint between photos; the views used to read a finish keep the colours as filmed.
