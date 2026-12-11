# Tana for Microsoft 365 Copilot

## What this is

This folder holds the sources of Tana's app for Microsoft 365 Copilot. The app is one agent, named Tana. Its only action is the Tana MCP server, so Copilot gets the same tools as every other Tana plugin. Copilot asks the server for its tools each time, so new Tana tools arrive without a new package.

The package Microsoft wants is a zip. It is built from these files and is never committed.

| File                       | What it is                                                                      |
| -------------------------- | ------------------------------------------------------------------------------- |
| `manifest.json`            | The app manifest (Microsoft 365 app manifest 1.31)                              |
| `declarativeAgent.json`    | The agent: name, description, starter prompts, its one action (schema v1.9)     |
| `ai-plugin.json`           | The action: the Tana MCP server and how to sign in to it (plugin manifest v2.4) |
| `instructions-preamble.md` | The start of the agent's instructions                                           |
| `color.png`, `outline.png` | The icons, made by `scripts/m365-icons.mjs` from `assets/icon.png`              |

Values that already live elsewhere in the repo are filled in by the build, never typed here:

| Token                              | Comes from                                                                                                                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `{{version}}`                      | `version` in `plugin.json`                                                                                                                                                     |
| `{{homepage}}`, `{{contactEmail}}` | `homepage` and `author.email` in `plugin.json`                                                                                                                                 |
| `{{privacyUrl}}`                   | `privacyPolicyUrl` in `.claude-plugin/plugin.json`                                                                                                                             |
| `{{mcpUrl}}`                       | the `tana` server in `mcp.json`                                                                                                                                                |
| `{{instructions}}`                 | `instructions-preamble.md`, then one line per skill from the `description` in each `skills/*/SKILL.md`. `implement-from-meeting` is left out, because it is for coding agents. |

### Build it

You need Node 20 or later and `zip`.

```
node scripts/build-m365.mjs --check
node scripts/build-m365.mjs
```

`--check` validates everything and writes nothing. The build writes `dist/tana-microsoft-365-<version>.zip`.

The build uses the auth config ID from Microsoft that is committed in `ai-plugin.json` (see the last part). To build against another registration, pass `--auth-config-id <id>` or `M365_AUTH_CONFIG_ID=<id>`. It goes into the built copy only.

`--with-skills` also puts the skills in the package as agent skills. Microsoft only turns these on behind preview settings today, so the normal package leaves them out.

When a GitHub release is published, a workflow builds the zip and attaches it to the release.

When the Tana icon changes, run `node scripts/m365-icons.mjs` and commit both PNGs.

## For the customer's IT administrator

This puts Tana in Microsoft 365 Copilot for the people you choose. It takes one upload. Every person then signs in to Tana once.

What you need:

- The zip from Tana: https://github.com/tanainc/tana-plugin/releases/latest/download/tana-microsoft-365.zip
- An admin role that can manage agents in the Microsoft 365 admin center, typically a role such as Global Administrator or AI Administrator. If you are unsure, check Microsoft's documentation for the admin center.

### Upload the app for your organization

1. Go to https://admin.microsoft.com and select **Agents** > **All agents** > **Add agent**.
2. Select **Choose file** and pick the Tana zip. The admin center checks the file. Then select **Next**.
3. Check that the name is Tana and the icon is the Tana mark.
4. Under **Publish**, choose the users or groups who can install Tana.
5. Under **Deploy**, choose the users or groups who get Tana installed for them. This is optional. To try it first, choose **Just me**. Then select **Next**.
6. Choose a policy: an existing policy template, a custom policy or the default policy. Then select **Next**.
7. Review the agent's permissions. Then select **Next**.
8. Select **Finish deployment**.

Groups must be top-level groups. Tana is not deployed to a group inside another group.

To make Tana easy to find, you can pin it:

1. In **All agents**, select the ellipsis (**...**) on the right and then **Manage pinned agents**.
2. Select **Pin agent**, find Tana, select it and select **Next**.
3. Choose **All users the agent is deployed to**, or **Specific users or groups the agent is deployed to**. Select **Save**.

Pinning needs the AI Administrator role. It can take up to six hours before people see the pin.

### What each person does

1. Open Microsoft 365 Copilot at https://m365.cloud.microsoft/chat.
2. Find the Tana agent. If your administrator installed Tana for you, it is usually in the **Agents** section of the sidebar. If you were only given the right to install it, look for Tana in the Agent Store.
3. Ask something, for example "Prep me for my next meeting."
4. The first time, select **Sign in to Tana**. Sign in with your Tana account in the window that opens.

After that, Tana works without signing in again. Small changes you ask for in your own notes can apply right away. Everything else becomes a proposal, which you approve in Tana.

### Who can use it, and Tana in the normal chat

The Tana agent works for people with a paid Microsoft 365 Copilot license, and for people without one on Microsoft's pay-as-you-go billing.

An agent's tools work only after a person picks the agent. To let people ask about Tana in any Copilot chat, an administrator can also add Tana as a connector in the admin center, under **Copilot** > **Connectors**. That needs no package, and it uses the auth config ID from the last part of this page. Copilot uses a connector only for people who have a paid Microsoft 365 Copilot license. The steps are in Tana's help guide: https://tana.inc/learn/guides/use-tana-with-copilot

## What is registered at Microsoft

Tana fills in these values. No secret is ever in this repo: Microsoft holds the working copy of the OAuth client secret, and Tana keeps a spare in its own secret store.

### OAuth registration in the Teams Developer Portal

Made at https://dev.teams.microsoft.com/tools/oauth-configuration. The ID it returns goes into `ai-plugin.json` as `reference_id`.

| Field                       | Value                                                       |
| --------------------------- | ----------------------------------------------------------- |
| Registration name | Tana |
| Base URL                    | https://home.tana.inc/mcp                                   |
| Client ID | `client_01M9J9JTXKT9XT2S3J082122RK` |
| Client secret | not in this repo |
| Authorization endpoint      | https://login.tana.inc/oauth2/authorize                     |
| Token endpoint              | https://login.tana.inc/oauth2/token                         |
| Refresh endpoint            | https://login.tana.inc/oauth2/token                         |
| Scopes                      | `openid profile email offline_access`                       |
| PKCE                        | On                                                          |
| Microsoft 365 organizations | Any Microsoft 365 organization                              |
| Apps                        | Any Teams app                                               |
| Return address at Microsoft | https://teams.microsoft.com/api/platform/v1.0/oAuthRedirect |
| Auth config ID | `MDkzOWIyYWQtOGZjZC00YWEwLWE4NjEtNmJkN2NmYjY4YTY3IyNlMWJiYTE5YS0yMWQyLTRmYWYtYjlmNS0zZmUwNDY5YWNmNTU=` |

The return address must also be allowed on Tana's side, in the OAuth client at https://login.tana.inc.
