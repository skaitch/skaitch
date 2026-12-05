# Install the SkAItch Desktop plugin

[Français](installer-plugin-skaitch-desktop.md) | English

The plugin lets **Codex**, in ChatGPT Desktop or in the terminal, use SkAItch BIM tools on projects stored on this computer. The ZIP includes the configured local MCP connection and the BIM skill. A standard ChatGPT conversation needs a separate remote connection to reach a local MCP server. [Connect a custom MCP server](https://developers.openai.com/api/docs/guides/custom-mcp-server)

## 1. Download the plugin from SkAItch

1. Open **SkAItch Desktop**.
2. Go to **Settings → MCP server** and turn on **Allow MCP clients**.
3. Click **Download the skaitch-desktop plugin**. Keep SkAItch Desktop open while you install and use the plugin.

![MCP server settings in SkAItch Desktop, showing the plugin download button](images/skaitch-plugin-parametres.png)

The `skaitch-desktop-agent-plugin.zip` file contains your secret MCP URL. Keep the archive and extracted files on your computer.

## 2. Add the plugin to Codex

Create a local folder, for example `plugins-skaitch`. Extract the ZIP into the `plugins/skaitch-desktop` subfolder. Put `plugin.json` directly inside that subfolder.

Inside `plugins-skaitch`, also create `.agents/plugins/marketplace.json`. Your folder should look like this.

```text
plugins-skaitch/
├── .agents/
│   └── plugins/
│       └── marketplace.json
└── plugins/
    └── skaitch-desktop/
        ├── plugin.json
        ├── mcp.json
        ├── assets/
        └── skills/
```

Paste the following into `marketplace.json`.

```json
{
  "name": "skaitch-desktop-local",
  "interface": {
    "displayName": "SkAItch Desktop local"
  },
  "plugins": [
    {
      "name": "skaitch-desktop",
      "source": {
        "source": "local",
        "path": "./plugins/skaitch-desktop"
      },
      "policy": {
        "installation": "AVAILABLE",
        "authentication": "ON_INSTALL"
      },
      "category": "Productivity"
    }
  ]
}
```

Open a terminal **in the `plugins-skaitch` folder**, then run these two commands with [Codex CLI](https://developers.openai.com/codex/cli).

```sh
codex plugin marketplace add .
codex plugin add skaitch-desktop@skaitch-desktop-local
```

If ChatGPT Desktop is already open, restart it. The plugin appears under **Plugins** in the **SkAItch Desktop local** marketplace. [Local marketplace documentation](https://developers.openai.com/plugins/build/plugins#install-a-local-plugin-manually)

## 3. Test the connection

In ChatGPT Desktop, start a **new Codex conversation → This computer**. In Codex CLI, start a new local session. Type `/mcp` to see the connected servers, then send this request. [Codex execution environments](https://learn.chatgpt.com/docs/environments/modes) · [Check MCP servers](https://learn.chatgpt.com/docs/extend/mcp)

> List my local SkAItch projects.

The plugin should call `list_projects` and show the active projects in your library. You can then ask it to open a project by name.

### If the project list does not appear

- **Server disabled**. Turn on **Allow MCP clients** in SkAItch Desktop.
- **Server stopped**. Check that SkAItch Desktop is open and that only one instance is using the MCP port.
- **Plugin missing**. Check that the folder matches `source.path` and that `plugin.json` is directly inside it. Then restart Codex.
- **Outdated connection**. If you changed the MCP port or revoked the local URL, download a new ZIP, replace the extracted files, and reinstall the plugin.

![MCP server status when MCP clients are disabled in SkAItch Desktop](images/skaitch-plugin-mcp-desactive.png)
