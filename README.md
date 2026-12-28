# Rogue KI for Pi

[![CI](https://github.com/sumpfgottheit/pi-rogue-ki/actions/workflows/ci.yml/badge.svg)](https://github.com/sumpfgottheit/pi-rogue-ki/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/sumpfgottheit/pi-rogue-ki)](https://github.com/sumpfgottheit/pi-rogue-ki/releases)
[![MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Rogue KI adds your [New API](https://github.com/QuantumNous/new-api) models to [Pi](https://pi.dev). Run `/rogue-ki` to connect, then `/model` to choose a model. Pi updates the list at startup and whenever you run `/reload`.

**Using Pi?** Start with [Connect to New API](#connect-to-new-api). You need your server address and a New API key.

**Running the server?** [Set up the model catalog](#set-up-the-model-catalog) first. Rogue KI needs a JSON file or service in addition to the standard New API endpoints.

![Pi model picker showing several models under newapi, with Cortecs selected](docs/models.png)

Each line is a model your server offers. Your administrator chooses the model IDs. The screenshot uses a demo catalog.

## Connect to New API

If your administrator has already set up Pi, open `/model` to see your models. Otherwise, follow these steps.

1. Install the extension once.

   ```sh
   pi install git:github.com/sumpfgottheit/pi-rogue-ki@v0.1.2
   ```

2. Sign in to your New API dashboard. Open **API Keys** and create a key for Pi.
3. Start Pi in a terminal and run `/rogue-ki`. Enter your server address, for example `https://api.example.org`.
4. At **Model catalog**, press **Enter** to accept `/rogue-ki/catalog`. If your administrator gave you a different path or URL, enter it here. Paste your **New API key** on the next screen.

   ![Pi offers /rogue-ki/catalog as the default path](docs/catalog.png)

   ![Pi masks the New API key as you enter it](docs/masked.png)

5. In **Overview**, choose **Save**. Open `/model` and select a model under `newapi`.

You can use these models now. If your server also offers models that need your own provider account, continue below.

## Bring your own key (BYOK)

**Bring your own key** means using a model through your team's New API server with **your own account at the model provider**. For these models, Pi needs a second API key.

Run `/rogue-ki`. If you see **Personal key for …**, your server offers a model that uses your own key. Otherwise, you can skip this section.

### Why two keys?

Suppose your team pays for **Atlas Chat** and offers **Orion Vision** to people with their own Orion account. Your New API key lets you use the team's server. Your Orion key tells Orion whose account to use for the request.

| Key | Where you create it | When Pi needs it |
| --- | --- | --- |
| New API key | Your team's New API dashboard → **API Keys** | For both models |
| Orion key | Your personal account on Orion's website | Only for Orion Vision |

### Who receives each key?

| When you use | Your team's New API server receives | The model provider receives |
| --- | --- | --- |
| Atlas Chat | Your prompt and your New API key | Your prompt and the team's provider key |
| Orion Vision | Your prompt, your New API key and your Orion key | Your prompt and your Orion key |

**Your team's server can read your personal key.** Use BYOK only with a server you trust.

**Who pays?** In this example, Atlas Chat usage goes on the team's account. Orion Vision usage goes on your personal Orion account. Your team may also count the request against your New API quota. Check with your administrator if you have a quota.

### Add a personal key

1. Create an API key in your Orion account. Pi hides Orion Vision until you add this key.
2. Run `/rogue-ki` and select **Personal key for orion**. The name comes from your server's catalog.
3. Paste your **Orion key** and press **Enter**. Leave the existing New API key in place.
4. Choose **Save**, open `/model` and select `newapi/team/orion`.

![Entering the personal Orion key in its own masked field](docs/personal.png)

![Overview after the user has configured both keys](docs/overview.png)

Orion Vision now appears in `/model` next to Atlas Chat.

**Configured** means that Pi has a key. The wizard checks the model list and catalog without making a paid inference request. The provider checks your personal key when you use the model.

To remove just the Orion key, open **Personal key for orion**, press **Enter** on the empty field, then **Save**. Atlas Chat remains available. To invalidate the key everywhere, revoke it at Orion.

## Manage your settings

- **Change server** clears all keys in the draft. **Change catalog** clears personal provider keys. Choose **Cancel without saving** to discard changes.
- **Clear credentials** followed by **Save and clear credentials** removes keys from your personal settings. **Restore managed defaults** followed by **Save** returns to the administrator's configuration when available.
- Pi stores personal settings in `~/.config/rogue-ki/config.json`. Keys are **plaintext**. The extension creates the directory with mode `0700` and writes the file with mode `0600`. Keep it out of shared folders and version control.

## Set up the model catalog

If you run the server, publish a JSON document at `/rogue-ki/catalog`. The standard New API model list tells Pi **which models the user can access**. Your catalog tells Pi **how to use each model**.

For example, if `GET /v1/models` lists `atlas-chat`, this is the smallest catalog you need.

```json
{
  "version": 1,
  "models": {
    "atlas-chat": {
      "display_name": "Atlas Chat",
      "context_window": 32768,
      "max_tokens": 4096,
      "input": ["text"],
      "reasoning": []
    }
  }
}
```

Use the exact model ID as the key under `models`.

For a second model, add another entry under `models`. The [two-model example](examples/catalog.json) adds Orion Vision with image input, reasoning levels, prices and a personal key. The `byok` field contains the **name** of the key Pi should ask for. Never put a key value in the catalog.

See the [server setup guide](docs/catalog.md) for all fields, the [BYOK request flow and channel configuration](docs/catalog.md#how-the-gateway-uses-both-keys), and managed installations.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| No models appear | Compare the exact IDs in both responses. Check required fields and `harnesses`. |
| No **Personal key for …** option | Check the user's access to the model, the `byok` label, the `internal` route and the catalog origin. |
| Personal key configured but chat fails | Check the key with its issuer. Verify that the proxy allows the team endpoint and forwards both headers. |
| Invalid catalog | Check for a JSON response with numeric `version: 1`. Some servers return an HTML login page on unknown paths. |
| HTTP 401 or 403 during setup | Check the New API key and permissions. A separate catalog host never receives the key. |

If the server is temporarily unreachable, Pi can reuse the last model list. Run `/reload` when the connection returns. An authentication error clears the cached list.

## Development

Tested with Pi 1.12.0 and Node.js 22 and 24. The extension needs no Python installation.

```sh
npm ci --ignore-scripts
npm run check
```

The tests drive the wizard and run the real Pi CLI against loopback servers with disposable credentials. The screenshots use demo data.

## Credits

| Role | AI model |
| --- | --- |
| Author | Astra 6.3 |
| Reviewer | Fable 5.2 |

Published by [sumpfgottheit](https://github.com/sumpfgottheit) under the [MIT license](LICENSE).
