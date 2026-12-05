import logo from '../../../../plugins/skaitch-web/assets/skaitch-icon.svg?raw';
import skill from '../../../../plugins/skaitch-web/skills/skaitch-web-mcp/SKILL.md?raw';
import mcp from '../../../../plugins/skaitch-web/mcp.json';
import manifest from '../../../../plugins/skaitch-web/plugin.json';

export const pluginVariants = {
  web: { name: manifest.name, displayName: manifest.extensions['com.openai'].interface.displayName, description: manifest.description },
  desktop: { name: 'skaitch-desktop', displayName: 'SkAItch Desktop', description: 'Connect Codex to local skAItch Desktop BIM projects.' },
  chatgpt: { name: 'skaitch-chatgpt', displayName: 'SkAItch for ChatGPT', description: 'Use SkAItch BIM skills and connect to local projects in ChatGPT Desktop.' },
  tunnel: { name: 'skaitch-chatgpt-tunnel', displayName: 'SkAItch for ChatGPT (Tunnel)', description: 'Use SkAItch BIM skills with a registered ChatGPT MCP connection.' },
} as const;

const desktopSkill = skill
  .replace('name: skaitch-web-mcp', 'name: skaitch-desktop-mcp')
  .replace(/## 0\. Context.*?(?=## Pick the mode)/s, `## 0. Context — always first

The \`skaitch-desktop\` server connects through the private URL in Desktop settings. Keep skAItch Desktop open.

1. Run \`list_projects\` to see the local library, then \`select_project\` to open the project in the editor.
2. Run \`list_spatial_structure\`, then \`select_storey\`. \`execute_script\` is disabled while change confirmation is enabled.
3. Changes apply directly; Accept or Refuse prompts appear only if change confirmation is enabled in settings.

`);

export function skaitchPluginFiles(connection: string | { appId: string }, target: keyof typeof pluginVariants) {
  const variant = pluginVariants[target];
  const openai = manifest.extensions['com.openai'];
  const remote = typeof connection !== 'string';
  const desktopInstructions = remote
    ? desktopSkill.replace('connects through the private URL in Desktop settings.', 'connects through the MCP server registered in ChatGPT.')
    : desktopSkill;
  return {
    'plugin.json': JSON.stringify({
      ...manifest,
      name: variant.name,
      version: manifest.version,
      description: variant.description,
      extensions: { ...manifest.extensions, 'com.openai': { ...openai, ...(remote && { apps: './.app.json' }), interface: { ...openai.interface, displayName: variant.displayName } } },
    }, null, 2),
    'assets/skaitch-icon.svg': logo,
    ...(remote
      ? { '.app.json': JSON.stringify({ apps: { [variant.name]: { id: connection.appId } } }, null, 2) }
      : { 'mcp.json': JSON.stringify({ ...mcp, mcpServers: { [variant.name]: { ...mcp.mcpServers['skaitch-web'], url: connection } } }, null, 2) }),
    [`skills/${variant.name}-mcp/SKILL.md`]: target === 'web' ? skill : desktopInstructions.replaceAll('skaitch-desktop', variant.name),
  };
}

