# Installer le plugin SkAItch Desktop

Français | [English](installer-plugin-skaitch-desktop.en.md)

Le plugin permet à **Codex**, dans ChatGPT Desktop ou dans le terminal, d’utiliser les outils BIM de SkAItch sur les projets de cette machine. Le ZIP contient la connexion MCP locale déjà configurée et le skill BIM. Dans une conversation ChatGPT classique, l’accès à un serveur MCP local exige une [connexion distante distincte](https://developers.openai.com/api/docs/guides/custom-mcp-server).

## 1. Télécharger le plugin dans SkAItch

1. Ouvrez **SkAItch Desktop**.
2. Allez dans **Réglages → Serveur MCP** et cochez **Autoriser les clients MCP**.
3. Cliquez sur **Télécharger le plugin skaitch-desktop**. Gardez SkAItch Desktop ouvert pendant l’installation et l’utilisation du plugin.

![Réglages Serveur MCP dans SkAItch Desktop, avec le bouton de téléchargement du plugin](images/skaitch-plugin-parametres.png)

Le ZIP `skaitch-desktop-agent-plugin.zip` contient votre URL MCP secrète. Gardez l’archive et les fichiers extraits sur votre ordinateur.

## 2. Ajouter le plugin à Codex

Créez un dossier local, par exemple `plugins-skaitch`. Décompressez le ZIP dans un sous-dossier `plugins/skaitch-desktop`. Le fichier `plugin.json` doit se trouver directement dans ce sous-dossier.

Dans le dossier `plugins-skaitch`, créez aussi le fichier `.agents/plugins/marketplace.json`. Vous devez obtenir cette structure.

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

Collez ce contenu dans `marketplace.json`.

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

Ouvrez un terminal **dans le dossier `plugins-skaitch`**, puis lancez les deux commandes suivantes avec [Codex CLI](https://developers.openai.com/codex/cli).

```sh
codex plugin marketplace add .
codex plugin add skaitch-desktop@skaitch-desktop-local
```

Si ChatGPT Desktop était déjà ouvert, relancez-le. Le plugin apparaît dans **Plugins**, dans le catalogue **SkAItch Desktop local**. [Documentation sur les catalogues locaux](https://developers.openai.com/plugins/build/plugins#install-a-local-plugin-manually)

## 3. Tester la connexion

Dans ChatGPT Desktop, ouvrez une **nouvelle conversation Codex → Cet ordinateur**. Dans Codex CLI, ouvrez une nouvelle session locale. Saisissez `/mcp` pour voir les serveurs connectés, puis envoyez cette demande. [Modes d’exécution Codex](https://learn.chatgpt.com/docs/environments/modes) · [Vérifier les serveurs MCP](https://learn.chatgpt.com/docs/extend/mcp)

> Liste mes projets SkAItch locaux.

Le plugin doit appeler `list_projects` et afficher les projets actifs de la bibliothèque. Vous pouvez ensuite lui demander d’ouvrir un projet par son nom.

### Si la liste ne s’affiche pas

- **Serveur désactivé**. Dans SkAItch Desktop, cochez **Autoriser les clients MCP**.
- **Serveur arrêté**. Vérifiez que SkAItch Desktop est ouvert et qu’une seule instance utilise le port MCP.
- **Plugin absent**. Vérifiez que le nom du dossier correspond à `source.path` et que `plugin.json` se trouve directement dans ce dossier. Relancez ensuite Codex.
- **Ancienne connexion**. Si vous avez changé le port MCP ou révoqué l’URL locale, téléchargez un nouveau ZIP, remplacez les fichiers extraits et réinstallez le plugin.

![État du serveur lorsque les clients MCP sont désactivés dans SkAItch Desktop](images/skaitch-plugin-mcp-desactive.png)
