# A side of a surveyed room can be open instead of a wall

**Accepted · 2026-12-23**

An open kitchen is a room of its own (name, area, finishes, technical points), yet one or more of its sides have no wall. Today every side of a surveyed room must carry a wall with a thickness, and reconstruction builds it. The user has to invent a partition, or survey one large room and lose the kitchen.

A room keeps a closed outline, and each side is either a **wall** (the default) or an **open side** (côté ouvert): a limit of the room where nothing is built. An open side keeps its identifier and its length, measured between the two walls or corners it joins. That length is a cote like any other: it helps resolve the room's shape (ADR 0009) and place its neighbours (ADR 0012).

## Rules

- **Whole side.** A side is entirely wall or entirely open. When a wall stops partway, a corner is added where it ends, with a 180° angle. ADR 0013 refused such a corner between two partitions because it does not exist on site; the end of a wall does.
- **No thickness.** An open side counts as 0 thick, known without measuring: it never makes a placement assumed, and the app never asks for its thickness. The wall's former thickness is kept in the file, unused, so that turning the side back into a wall loses nothing.
- **Links.** Two open sides of neighbouring rooms are linked like two faces (ADR 0008, 0013), on the same line. An open side is only linked to an open side: marking one side open does the same to the sides linked to it. If one of those is also linked to a room that keeps its wall, the app asks to add a corner first.
- **Rooms stay where they are drawn.** Two rooms drawn a wall apart are not moved when their sides are opened: the app offers to place one against the other (ADR 0012).
- **Without a neighbour.** An open side may have no link: the room beyond is not surveyed yet, or it opens onto the outside.
- **Nothing hosted.** An open side holds no door, window or technical point, and no wall photo. A side that has some cannot be marked open until they are moved or deleted; the app lists them and deletes nothing itself.
- **Partial openings stay walls.** A lintel, a half-height wall or a bar is built, so it stays a wall. A doorless passage (`none`) already covers an opening under a lintel.
- **Frozen rooms** are not changed, including through a link.

## Drawing and areas

An open side is drawn as a thin dashed line in the Survey app and the Survey tab. Each room keeps its own area. Rooms joined by open sides also show a combined area, computed and never stored; no extra room is created for it.

## Reconstruction

An open side produces no BIM wall. The walls on either side of it stop on its line, without going round the corner. Both spaces are created as usual, sharing that edge, and its measured cote is kept.

When a side becomes open after a first reconstruction, its former BIM wall is deleted through the survey correlation. If that wall was changed by hand, it is reported as a conflict, as for any other deletion.

For survey reliability (ADR 0016), an open side counts as measured when its length is; its thickness is ignored.

## In the model and in IFC

The editor's model follows IFC, so an open side is an element of it, not a missing wall: a `VirtualElement` (`IfcVirtualElement`) with a line, a height (the lower of the two ceilings) and the rooms it bounds. It has no thickness, material or quantity.

- **One element per opening.** Two open sides facing each other share one element over the stretch they have in common, whatever the order of the rooms. What has no room across it gets an element of its own, bounding a single room. A new reconstruction finds each of them again; closing the side deletes it and brings the wall back.
- **IFC.** The element carries a `FootPrint` line and a vertical surface, never a body. Each room refers to that same element through its own `IfcRelSpaceBoundary`, marked `VIRTUAL`, and `INTERNAL` between two rooms or `NOTDEFINED` when nothing is known beyond. Both are read back on import.
- **Other tools' files.** An element drawn in a way skAItch does not read (no line, or a bent one) is not shown, and saving leaves it as it is in the file.
- **Walls, doors and windows too.** Each stretch of a room along a wall has its own boundary, marked `PHYSICAL`: `EXTERNAL` when the wall is marked external, `INTERNAL` when another room is across, `NOTDEFINED` otherwise. It covers the wall's whole face. A door or a window has its own over it, for the part each room sees, from its sill and up to that room's ceiling. When saving into an existing file, skAItch only replaces the ones it wrote, and keeps `EXTERNAL` on an imported wall, whose side the importer does not read.
- **Saving again.** What an earlier save wrote for elements made in the editor is taken out of the file before they are written again, so each is there once. The old placements and shapes of changed elements go too, but nothing that was already unused in the original file.
- **Opening again.** The 3D view shows the stored file as it is only if the model has not moved on since; otherwise it is brought up to date first.
- **In the editor** it is a thin dashed line on the plan and on sheets, listed under Open sides, and nothing in 3D. It moves with its rooms when they all move, stays put when dragged alone, and is not copied. Deleting a room removes it from the element, which goes with its last room.
- **Drawn by hand.** For rooms that do not come from a survey, a line drawn along the side of a room, or between two, makes the same element: laid on that side or halfway between the two, over the part with no wall yet, under the lower ceiling. Where no room has a side, or a wall already stands, nothing is made and the app says why. A reconstruction leaves it alone.

## Survey file

A wall entry gains an optional `open: true`; when absent, the side is a wall. This is survey format 11, with no change to older content. As with room captures, version 11 is written only when the survey has an open side, so other surveys stay readable by older versions. An older skAItch refuses a version 11 survey rather than building walls that do not exist.

## Considered Options

- **Delete the wall between two surveyed rooms** (the magicplan method): no format change, but the length and the link between the rooms go with it.
- **A wall of zero or tiny thickness** (Chief Architect's room divider): every reader would have to recognise a special thickness, and it would become a real wall wherever one forgets.
- **A full-width, full-height doorless passage:** possible today, but it leaves a wall in the model, its quantities and the IFC export.
- **One large room divided by free lines** (Revit's room separation lines): suits a drawn plan, but the parts would have no sides or cotes of their own, on which the survey relies.
- **An open stretch within a wall side:** avoids the added corner, but links, cotes and reconstruction would all have to handle sides that are part wall, part open.

## Consequences

- Code that reads a side's thickness must go through one function that returns 0 for an open side. Placement, the global plan, link creation and reconstruction read `thickness_m` directly before this decision; checks and reliability read its status, which must count as measured for an open side.
- Adding a corner is refused today on a side linked to another room, and turns the measured length into an estimate. Marking where a wall stops needs both lifted: the links are shared out between the two parts, the distance typed is a measured length, and what is left of the side is one too when the whole side was measured (an estimate otherwise).
- Where a wall stops partway, its BIM wall must end square at the added corner: joining two nearly parallel axes at their intersection, as for other corners, could throw its end far away.
- The automatic pairing of facing walls at reconstruction must skip open sides, so that it never brings a wall back.
- Finishes, wall elevations, room captures and the AI survey tools must not present an open side as a wall surface.
- To be covered by tests: a 180° corner in the room solver, two rooms joined only by an open side, a wall that stops partway, and a side turned open after a first reconstruction.
- The glossary (CONTEXT.md) gains **Open side**, and the definition of linked faces is extended to it.
