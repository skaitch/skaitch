# Allow a separate vision model for floor plan recognition

**Accepted · 2026-12-19** (desktop app only)

Reading a floor plan requires image understanding. Editing the project requires tool calls and access to project context. A single provider may support only part of that workflow. During a Muse Glimmer 1.5 trial, Inworld rejected a 22,741-character request because the account allowed 20,000 characters and disabled tool calls. Whether that account accepts a plan image with a short prompt remains unverified.

Keep the main agent responsible for conversation and all project tool calls. Let users optionally configure a vision model with its own API base URL, model ID and credentials. Without that configuration, keep the existing single-model workflow. Requiring two models would add setup and latency for users whose main model already handles both tasks.

For plan recognition, send the vision provider only the selected image and a short extraction prompt. Omit chat history, project data beyond the image and tool definitions. Pass the main agent a validated JSON description of walls, openings, rooms and visible dimensions. Include image width and height, use pixel coordinates from the top left and preserve the units of printed dimensions. Mark unreadable measurements as unknown. Ask for a reference length when scale cannot be established.

Treat extracted text and geometry as observations. Only the main agent may apply changes through existing tools. If recognition fails or the result is malformed, report the failure and leave the drawing unchanged. Do not silently continue without the analysis.

A description loses detail, so the second model must never make a capable main agent worse. When the main model reads images, send it the original image as well and present the observations as hints that the image overrides. When it cannot, or when its capabilities are unverified, send the observations alone and warn in the settings. The settings state that both providers may receive the plan.

Reuse observations for the same image and vision model only within the tool rounds of one answer. A new request carrying the plan triggers a fresh reading so a missed feature can be reconsidered.

The extra request adds latency and can lose visual detail. With a main agent that cannot read images, it lets us compare vision models on the same plan while holding the drawing agent constant. For the Glimmer trial, verify image acceptance and compare openings and dimensions against a known plan before evaluating the generated drawing.
