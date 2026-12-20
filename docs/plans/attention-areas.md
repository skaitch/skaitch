# Attention areas

## Validated choices

- Create an area from the toolbar, from the AI chat before sending a message, or from the context menu around the current selection.
- Draw a rectangle by default or choose a polygon. Allow moving and resizing the boundary.
- After drawing, show a floating editor for the optional instruction.
- Use A to start drawing an attention area. Preserve Ctrl+A and Cmd+A for selecting all.
- Apply the definitions in [the glossary](../../CONTEXT.md) and adopt [incremental conversations](../adr/0023-incremental-ai-conversations.md) before implementing attention areas.

## Lifetime

- Completing a new area replaces the current set. Hold Shift while drawing to add an area to the set.
- Keep areas across replies. Clear the set on Escape, a conversation switch or a change of active storey. Returning to a previous storey does not restore its areas. Never save areas in the project or restore them from chat history.
- Clearing areas updates the current context without rewriting previous messages. There is no area manager or progress tracking.

## Editor display

- Draw a coloured dashed outline with a 10% opacity fill. Place a numbered badge at the top left.
- Show the instruction on hover and resize handles on selection. Provide a global visibility toggle.
- Keep overlays in the editor and exclude them from IFC, PDF and print output by default.

## Selection and attention areas

- With only a selection, target the selected elements. With only an area, examine the whole area for errors and omissions.
- Prioritise selected elements inside the targeted area. A selection outside the area remains valid.
- All areas are indicative. Follow the user's request when editing beyond the outline, for example to connect a missing partition to a nearby wall. Crossing the outline alone never triggers a rejection, retry or approval request.

## Loading context

1. In the integrated chat, append the initial current area numbers, coordinates and instructions, then only changes, including removals. Desktop MCP clients request this information through read tools.
2. Fetch corresponding BIM elements only on demand.
3. Fetch matching image crops only on demand. Reuse unchanged crops independently.

## Desktop MCP access

- External clients can list current areas and retrieve an area by its displayed number, including its instruction, storey coordinates and corresponding BIM elements.
- On demand, provide matching crops of the reference plan when available and the current model view, with the same 15% context margin as in the integrated chat.
- Area management stays in the user interface. MCP clients can read areas but cannot create, edit or delete them. Existing permissions for editing BIM elements remain unchanged.
