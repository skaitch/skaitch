import { TOOLS as MCP_TOOLS } from '../mcp-tools.js';
// Code Mode exposes only project queries that run against an editor snapshot.
export const CODE_MODE_TOOLS = [
  'list_spatial_structure', 'list_ifc_entities', 'get_element_properties',
  'get_background_geometry', 'get_survey', 'measure_distance',
] as const;

export const CHAT_SKILLS = {
  analyze_model: {
    description: 'Compare storeys, inspect quantities and summarize model data.',
    instructions: 'Use execute_script for queries across storeys. List the spatial structure, filter IFC entities by storey and class, then query properties only for matching IDs. Aggregate inside the script and return compact JSON with units and missing values. Do not substitute estimates for unavailable measurements.',
  },
  edit_model: {
    description: 'Create, update or delete BIM elements.',
    instructions: 'Identify the target storey and element IDs before editing. Discover the exact tool schema with search_tools and invoke it with call_tool. Use align_storey to align one storey horizontally onto another and report any stair opening warnings. Use the calibrated plan and existing geometry for other placements. Respect validation decisions and use the actual returned geometry or IDs for dependent edits.',
  },
  identify_finishes: {
    description: 'Identify paint, wall and floor coverings from survey photos or filmed surfaces. Propose finishes when requested.',
    instructions: 'Use get_survey on the relevant storey. Match the requested room and face through their bim ids or names. Use survey room and wall ids for the tools. Discover get_survey_photo, get_filmed_surface and, for proposals, propose_surface_finishes with search_tools. Use call_tool for one image per round. For each requested surface inspect available photos matching its wall_id or floor/ceiling with get_survey_photo(photo_id). It is sharper than the film and prevails over it. If filmed_images > 0, use get_filmed_surface(storey_id, room_id, surface) for a localized view and its photo number for an original frame when needed. Use either source alone when the other is unavailable. Record observations before requesting the next image. For questions answer in chat only. When asked to propose finishes, call propose_surface_finishes for supported surfaces with apply=false. For a requested change use apply=true. Use resolve_room_proposals for pending proposals. Judge the surface itself, not the furniture in front. Through an opening you see the next room: its walls, colours and lighting say nothing about this surface. Correct colours for the lighting by comparing with things known to be white. The edges of a view may show a few centimetres of the neighbouring surface. Report hidden or undocumented surfaces without guessing. Stop if image access is refused.',
  },
  identify_furniture: {
    description: 'Find the furniture, kitchen units and appliances of a surveyed room from its wall photos and its film, and propose or place them.',
    instructions: 'Read get_survey for the room id, its wall ids, its photos and filmed_images. Either source is enough: wall photos without a film, or a film without photos. First read the schemas of get_filmed_surface and propose_room_furniture with search_tools, the models with get_catalogue_by_type (Furniture), and the furniture already in the room with list_ifc_entities: never propose it again. You see one image per turn, only in the turn that follows its call: write down what you measure before asking for the next one.\n0. Wall photos first: when photos has pictures of walls, open each of them with get_survey_photo before anything else, filmed or not. They are sharp and taken facing the wall: they decide which pieces exist, in what order, where the joints are, and the model of each. For each one write from left to right every base unit and filler with the left and right edges of its front on the picture (0 to 1), then wall cabinets, hood, hob, sink, shelves fixed to the wall, lamps and appliances. Note also what the picture shows of the rows of the next walls, at its left and right.\nWith a film too, the views to scale only give the metres: match each joint of the photo to the nearest of upright_lines. When they disagree on whether a joint or a piece exists, the photo is right: a line that the photo does not show is not a joint, and a joint of the photo without a line is placed by proportion between its neighbours. Walls without a photo are read on the film alone.\nWithout a film, or for a wall that it does not show, measure on the photo. Fronts of base units stand about 0.60 m before the wall, so scale them with two marks at that same depth: usually the inner corners, where this row meets the rows of the next walls, at x_m 0.60 and wall length less 0.60. Between two marks, x_m = x1 + (p - p1) / (p2 - p1) * (x2 - x1). Compute every joint this way, then round to usual widths only by a few centimetres, so that the units and fillers fill the row exactly; with no second mark, take a unit of certain width. For what is on the wall itself, such as wall cabinets, hood and shelves, use the corners of the wall and its openings, or a cote typed on the photo. Worktops are 0.90 m high unless the photo says otherwise. Propose the units with propose_room_furniture (surface: the wall id, x_m, y_m, w_m, h_m, depth_m), the worktops and the appliances on them with surface "floor", one straight run each, rather than create_furniture, which checks nothing. Then skip steps 1 to 4, deal with to_check, and open the photo again to compare. Units of the next walls seen at the edge of a photo are placed as estimated. Say at the end that these sizes are estimated, and which walls have neither photo nor film: never invent what stands there, ask for a photo of them.\n1. Overview of the film: get_filmed_surface with surface "room". List every piece of furniture of this room, including those in the middle, worktops that jut out, every lamp that hangs and every appliance on the worktops (coffee machine, kettle, toaster, food processor, microwave), with the photos that show it. Leave out other small objects and what belongs to the next room. Keep this list: each line must be placed or explained at the end.\nThe views to scale (wall with depth_m, floor with height_m) are precise in metres; rectangles on photos of the film are only approximate. Measure everything you can on the views to scale.\n2. Worktops from above: get_filmed_surface with surface "floor" and height_m 0.9. Write down the outline of the worktops, the ends of a peninsula, and the sides of the hob and of the sink. Propose every worktop, one piece for each straight run, along the walls too: base units do not bring it. A peninsula, an island or a worktop that juts out is proposed from this view, with surface "floor", its rectangle, height_m (its top), and facing; use the island model when it goes down to the floor, a worktop model for a slab alone; it may go on behind an opening. A peninsula normally starts at a wall: follow its worktop to that wall, across the corner, even when objects lie on it. In a corner one worktop fills the corner and the others stop against it: leave no empty strip and shorten the end that touches, not the other one. For a table use height_m 0.75. The hob, and a sink wider than its unit, are pieces of their own: propose them on their wall, x_m and w_m as read, from 1 cm above the worktop down to 5 cm below; what is under them is a plain unit. On the same view, read where each appliance touches the worktop, not its top, which leans outwards, and propose it with surface "floor", this rectangle, its model and height_m, its top; the wall view shows how high it is. The hob and sink positions read here also settle those of their units on the walls, where left and right are those of the wall view.\n3. Cupboards and appliances in a row along a wall: for each wall that has some, get_filmed_surface with the wall id and depth_m 0.6, and depth_m 0.35 for wall cabinets or a hood. Never measure furniture on the view without depth_m. The answer gives upright_lines, measured on the picture: choose among them the joints between the fronts, and take the sides of units from them. A unit goes from one joint to the next, and nothing else splits it. Never invent a joint that would be hidden: without a line, the unit goes on to the next one. The dotted blue lines are borders between photos: a change of colour there is not the edge of a cabinet, whose front goes on across it. Do the same for a peninsula or an island: a worktop is held by units, drawers and an end panel, which face the room. Ask for the view of the wall or opening behind it, with as depth_m the distance from that wall to its front edge less 0.05, and place its units there with own_depth_m; an open bay between two units stays empty, and a panel is a volume a few centimetres wide without a model. Models: drawers are cuisine-meuble-tiroirs, visible shelves cuisine-meuble-ouvert, a door cuisine-meuble-bas whatever its width; cuisine-colonne only where the glass door of an oven shows; a tall unit of about 0.60 m with two plain doors one above the other is usually a built-in fridge, cuisine-refri-encastre; other plain tall doors are cuisine-colonne-rangement. Every side of the room is looked at with a depth_m, even one that is an opening. Never fill a row with equal units. Units are usually 0.15, 0.30, 0.40, 0.45, 0.50, 0.60, 0.80, 0.90, 1.00 or 1.20 m wide: use these to round a reading by a few centimetres, never to replace it. Drawers as wide as one front are a single unit, often 0.90 to 1.20 m, even under a smaller hob. A narrow front in the corner itself is a filler; between two joints elsewhere, even 0.15 m wide, it is a unit. When a seam or hatching hides a joint, the wall photo decides, or an original photo of the film. A hood hangs centred above its hob: when their middles differ, read both again. Wall cabinets often go on to the corner: read their four edges, and leave out the side of a cabinet that belongs to the next wall. On a wall view, what stands against its first or last 0.35 m (0.60 m for base units) is usually the side of the row of the next wall: a cabinet there needs a door of its own that you see. When something in front hides fronts, ask for the view again with without_photos. Propose each unit once, on the wall behind it, all the units of a wall in one call; pieces must not overlap. Then call get_filmed_surface again for that wall and depth: the units are drawn in pink on it. Do so for every view of compare_again_on, after corrections too. Compare every side with the joints, and deal with each line of to_check, there and in the answer to your proposal: correct the unit, or open an original photo and say what it shows. Never declare a unit right while a line about it remains. Send a wrong unit again under the same name, with the same surface, to correct it; delete one that should not exist. Go to the next wall only when the sides fall on the joints, after two corrections at most.\n4. What the views to scale cannot give, such as lamps and chairs: get_filmed_surface with surface "room" and photo, for two or three photos of it taken from different places. On each one read the rectangle around the whole piece, down to where it touches the floor. Use 0 or 1 where the photo cuts it and leave out an edge that something hides. When a photo is too close or cuts the piece on two sides, open those of same_place_on_photos, given with it, even when the overview does not show them, until one shows the piece whole. Do not leave out a lamp before trying two of them, nor say that it is in another room because one photo does not show it. A hanging lamp is deco-suspension: its rectangle goes from the bottom of the shade to the ceiling. Then call propose_room_furniture with photos, the nearest model, against, and facing when you can see it; raised for what hangs. Give each piece its own name. Do not propose again as a photo piece what you measured on a wall.\n5. Check: after pieces from the floor view, ask for the same view again and compare the pink rectangles with the edges. For photos, the answer gives the size found, its distance to each wall, the edges that do not fit and other photos that may show the piece. Look at one of those photos: the pieces are drawn on it, whether created or proposed. When a box is off or does_not_fit is given, send the piece again under the same name with better rectangles or one more photo, twice at most.\nUse the nearest model and the colour of the fronts. In the same answer as a proposal, ask for the next image, and go on without stopping to ask whether to continue. If the user refuses access to the images, stop. Before ending, go through the lists of the wall photos and of the overview and place what is missing. End with a short list, say what you could not see or what stays estimated, and distinguish proposals from created pieces. Proposals are shown nowhere in the application: say that nothing is in the model yet, and ask whether to create them. Use apply=true when asked to create or place furniture: a piece from photos sent again under the same name is corrected, not created twice. For existing proposals use resolve_room_proposals with ids from get_survey instead of recreating them.',
  },
} as const;

const CHAT_CONTROL_TOOLS = [
  { name: 'search_tools', hint: 'Find input schemas by exact tool name or short English keywords. Returns up to three matches.' },
  { name: 'load_skill', hint: 'Load a workflow: ' + Object.entries(CHAT_SKILLS).map(([id, skill]) => id + ' — ' + skill.description).join(' ') },
  { name: 'call_tool', hint: 'Invoke a discovered BIM tool. Pass its exact name and its arguments as a JSON object encoded as a string.' },
];

const LOCAL_TOOL_HINTS = [
  ...CHAT_CONTROL_TOOLS,
  { name: 'execute_script', hint: `Run a read-only JavaScript async function body against the open project. Prefer this for loops, dependent queries and batching. Use callTool(name, args) with: ${CODE_MODE_TOOLS.join(', ')}. Return a compact JSON value. Use search_tools for argument schemas.` },
  { name: 'get_storey_plan_image',   hint: 'récupère l\'image du plan de l\'étage actuel' },
  { name: 'create_ifc_element',      hint: 'ifc_type/type, geom, properties?, name?, storey_id? — crée un élément IFC rendu en 2D' },
  { name: 'update_ifc_element',      hint: 'id, geom?, properties?, name? — met à jour un élément IFC et resynchronise la 2D' },
  { name: 'delete_ifc_element',      hint: 'id ou ids[] — supprime les éléments IFC et dépendances 2D' },
  { name: 'inject_ifc',               hint: 'ifc_text, filename? — à utiliser seulement si l’utilisateur demande explicitement de remplacer le modèle par un IFC généré complet' },
];

export const TOOL_HINTS = [
  ...MCP_TOOLS.map(tool => ({ name: tool.name, hint: tool.description ?? tool.name })),
  ...LOCAL_TOOL_HINTS.filter(local => !MCP_TOOLS.some(tool => tool.name === local.name)),
];

export const CHAT_TOOL_HINTS = TOOL_HINTS.filter(tool =>
  tool.name === 'execute_script' || CHAT_CONTROL_TOOLS.some(control => control.name === tool.name));

export function searchChatTools(value: unknown, available?: ReadonlySet<string>) {
  const query = typeof value === 'string' ? value.trim().toLowerCase().slice(0, 120) : '';
  const discoverable = TOOL_HINTS.filter(tool => !CHAT_TOOL_HINTS.includes(tool) && (!available || available.has(tool.name)));
  const exact = discoverable.find(tool => tool.name === query);
  if (exact) return { tools: [{ ...exact, inputSchema: getToolSchema(exact.name) }] };
  const words: string[] = query.match(/[a-z0-9]+/g) ?? [];
  const matches = discoverable.map(tool => ({
    tool,
    score: words.reduce((score, word) =>
      score + (tool.name.includes(word) ? 4 : tool.hint.toLowerCase().includes(word) ? 1 : 0), 0),
  }));
  return { tools: matches.filter(match => match.score > 0).sort((a, b) => b.score - a.score).slice(0, 3)
    .map(({ tool }) => ({ ...tool, inputSchema: getToolSchema(tool.name) })) };
}

export function getToolSchema(name: string): Record<string, unknown> {
  const shared = MCP_TOOLS.find(tool => tool.name === name);
  if (shared) return shared.inputSchema;
  const schemas: Record<string, Record<string, unknown>> = {
    search_tools: {
      type: 'object', properties: { query: { type: 'string' } }, required: ['query'],
    },
    load_skill: {
      type: 'object', properties: { id: { type: 'string', enum: Object.keys(CHAT_SKILLS) } }, required: ['id'],
    },
    call_tool: {
      type: 'object', properties: { name: { type: 'string' }, arguments_json: { type: 'string' } },
      required: ['name', 'arguments_json'],
    },
    execute_script: {
      type: 'object',
      properties: { code: { type: 'string', description: 'JavaScript function body using callTool(name, args) and return.' } },
      required: ['code'],
    },
    get_storey_plan_image: { type: 'object', properties: {}, required: [] },
    create_ifc_element: {
      type: 'object',
      properties: {
        ifc_type: {
          type: 'string',
          description: 'IFC type. 2D/3D generated geometry is supported for IfcWall, IfcWallStandardCase, IfcDoor, IfcWindow, IfcSpace, IfcSlab, IfcRoof, IfcStair, IfcAnnotation, IfcFurnishingElement. Other IFC classes are stored as generic IFC elements and can carry raw/3D geometry metadata.',
        },
        type: {
          type: 'string',
          description: 'Optional app type: Wall, Door, Window, Room, Slab, Roof, Stair, Dimension, Furniture, or a generic IFC/app type',
        },
        name: { type: 'string' },
        storey_id: { type: 'string' },
        geom: {
          type: 'object',
          description: 'Geometry. Wall: {x1,y1,x2,y2,thickness,height}. Door/Window: {wallId,t,width,height,sillHeight?}. Room/Slab: {polygon:[[x,y],...],height?/thickness?}. Roof: {polygon, roofType: flat|shed|gable|hip|custom, pitch (deg), elevation (eave height, m), overhang, thickness, edges?: [{gable, pitch}] per polygon edge}. Dimension: {x1,y1,x2,y2}. Stair: {x,y,rotation,width,going,targetId,form:straight|quarter|doubleQuarter|half|spiral,count? (omit for automatic),flightLengths?:number[],landings?:[{length,width}],turnRadius? (inner radius of winders),turn:1|-1,landing,radius (spiral inner radius; diameter=2*(radius+width)),railLeft,railRight,railHeight,railStyle:bars|solid}. Furniture/generic 3D proxy: {x,y,w,d,h,rotation}. Generic IFC classes may also store arbitrary geometry metadata.',
        },
        properties: {
          type: 'object',
          description: 'IFC/app properties to merge onto the element, e.g. LoadBearing, IsExternal, PredefinedType, Material, FireRating.',
        },
      },
      required: ['ifc_type'],
    },
    update_ifc_element: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Element ID or GlobalId' },
        name: { type: 'string' },
        geom: { type: 'object', description: 'Partial geometry patch merged with the existing 2D geometry' },
        properties: { type: 'object', description: 'Partial IFC/app properties patch' },
      },
      required: ['id'],
    },
    delete_ifc_element: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Single element ID or GlobalId' },
        ids: { type: 'array', items: { type: 'string' }, description: 'Multiple element IDs or GlobalIds' },
      },
      required: [],
    },
    inject_ifc: {
      type: 'object',
      properties: {
        ifc_text: {
          type: 'string',
          description: 'Complete IFC STEP text starting with ISO-10303-21 and containing a valid IFC project, storey, walls, slabs, spaces, doors, windows, and annotations when applicable.',
        },
        filename: { type: 'string', description: 'Suggested filename for the generated IFC' },
      },
      required: ['ifc_text'],
    },
  };
  return schemas[name] || { type: 'object', properties: {}, required: [] };
}
