# Rogue KI for Pi

[![CI](https://github.com/sumpfgottheit/pi-rogue-ki/actions/workflows/ci.yml/badge.svg)](https://github.com/sumpfgottheit/pi-rogue-ki/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/sumpfgottheit/pi-rogue-ki)](https://github.com/sumpfgottheit/pi-rogue-ki/releases)
[![MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Use your [New API](https://github.com/QuantumNous/new-api) models in [Pi](https://pi.dev). Run `/rogue-ki` to connect your account, choose a catalog and add optional personal provider keys. Pi refreshes the model list at startup and on `/reload`.

![Rogue KI in Pi showing two available models and a configured personal key for Orion](docs/overview.png)

New API tells Pi which model IDs your key can use. A small JSON catalog adds the context window, output limit, input types, reasoning levels and prices for each ID. One catalog can serve an entire team. Each person sees only the models available to their account.

**Server requirement:** Your operator must provide a [version 1 catalog](#build-a-model-catalog). The default path is `/rogue-ki/catalog`. This is an extra endpoint to set up alongside New API. A static JSON file is enough for ordinary models.

## Install

Tested with Pi 1.12.0 and Node.js 22. The extension runs in Pi without Python or a separate sync command.

```sh
pi install git:github.com/sumpfgottheit/pi-rogue-ki@v0.1.2
```

If an administrator already installed Rogue KI, skip the install command. Open Pi in a terminal and run `/reload` if it was already running.

## Connect your account

1. Open **API Keys** in New API and create or select your personal key.
2. Run `/rogue-ki` in Pi. Enter the server URL, for example `https://api.example.org`. A trailing `/v1` is fine.
3. Press **Enter** to accept `/rogue-ki/catalog`, or enter another path starting with `/` or a full HTTPS URL.
4. Paste your New API key into the masked field. Pi checks the model list and catalog without sending a prompt.
5. If the overview offers **Personal key for …**, select it to add an optional provider key. Choose **Save**, then open `/model` and select a model under `newapi`.

| Choose a catalog | Enter your New API key |
| --- | --- |
| ![Pi offering the default catalog path](docs/catalog.png) | ![Pi masking the pasted API key](docs/masked.png) |

The screenshots show a local demo using the [example catalog](examples/catalog.json). HTTPS is required except on loopback. URLs cannot contain credentials, query strings or fragments.

### Choose between inference providers

Open `/model` to see the IDs available through New API. For example, `newapi/cortecs/deepseek-v4.1-flash` and `newapi/openrouter/deepseek-v4.1-flash` let you choose the same model through two different upstreams. The gateway defines these IDs. Pi keeps the provider name `newapi` for both.

![Pi model picker with Cortecs selected and examples from Command Code, Entrim, OpenCode, OpenRouter and TensorX under newapi](docs/models.png)

This screenshot uses an expanded local demo catalog. Your gateway determines which models and providers appear. The demo makes no requests to those providers.

## Build a model catalog

Suppose `GET /v1/models` returns the following list for a user.

```json
{
  "data": [
    { "id": "atlas-chat" },
    { "id": "team/orion" }
  ]
}
```

Serve the following JSON at `GET /rogue-ki/catalog`. You can copy [examples/catalog.json](examples/catalog.json) and replace the example IDs and values with those of your models.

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
    },
    "team/orion": {
      "display_name": "Orion Vision",
      "context_window": 131072,
      "max_tokens": 8192,
      "input": ["text", "image"],
      "reasoning": ["off", "low", "medium", "high"],
      "cost": { "currency": "USD", "input": 0.5, "output": 1.5 },
      "harnesses": ["pi"],
      "byok": "orion"
    }
  },
  "routes": {
    "atlas-chat": "local",
    "team/orion": "internal"
  },
  "missing": []
}
```

The keys of `models` must match the IDs returned by New API **exactly**, including any slashes. Pi registers `newapi/atlas-chat` immediately. It adds `newapi/team/orion` once the user supplies a personal key named `orion`. To start with just one ordinary model, keep the `atlas-chat` profile and remove the other entries.

### Response fields

| Field | Meaning |
| --- | --- |
| `version` | Required. The number `1`. |
| `models` | Required. An object mapping each model ID to its profile. |
| `routes` | Maps model IDs to `local`, `internal` or `external_direct`. Required for a personal key, where the value must be `internal`. |
| `missing` | Optional list of IDs for which the server has no complete profile. Pi skips models without a usable profile. |
| `generated_at` | Optional Unix timestamp in seconds. Useful for dynamic catalog servers. |

### Model profiles

| Field | Required | Meaning |
| --- | --- | --- |
| `display_name` | Yes | A printable name of 1–128 characters. |
| `context_window` | Yes | Total context size in tokens. |
| `max_tokens` | Yes | Maximum output tokens. Both limits must be positive integers, with `max_tokens` smaller than `context_window`. |
| `input` | Yes | Use `["text"]` or `["text", "image"]`. |
| `reasoning` | Yes | Use `[]` for no reasoning, `["unspecified"]` for Pi defaults, or list supported levels from `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`. |
| `cost` | No | `input` and `output` are USD per million tokens. Pi displays zero for missing or non-USD prices and for cache rates. The gateway determines actual charges. |
| `harnesses` | No | Omit for Pi, or include `"pi"` in the array. Other profiles are skipped. |
| `byok` | No | A label for a personal key. Start with a lowercase ASCII letter, then use lowercase letters, digits or hyphens, up to 32 characters total. Never put a key value here. |

The extension fetches the catalog separately from the model list. It sends the New API key to the catalog only when the scheme, host and port match the New API server. A catalog on another origin must allow anonymous reads. Pi rejects redirects during discovery. Keep private model names out of public catalogs.

## Bring your own key (BYOK)

A BYOK model requires a same-origin catalog, the `internal` route and a gateway that supports the team endpoint. The label lets several models from one provider share the user's key. Only reuse a label for models that should receive the same credential.

![Masked personal key input for the Orion team model in Pi](docs/personal.png)

| Request | Destination on the New API server | Credentials |
| --- | --- | --- |
| Regular chat | `POST /v1/chat/completions` | New API key in `Authorization` |
| BYOK chat | `POST /team/v1/chat/completions` | New API key in `Authorization` and the personal key in `X-Office-Inference` |

Both headers use the `Bearer` prefix. The gateway can read the personal key. Use a trusted gateway, redact both headers from logs, and route each BYOK model to its intended provider only. Do not configure a shared fallback key for that model.

For an OpenAI-compatible New API channel, map the team endpoint to the chat endpoint on your gateway and set this header override on the matching channel.

```json
{
  "Authorization": "{client_header:X-Office-Inference}"
}
```

The override replaces the outgoing authorization header after New API authenticates the user. Avoid wildcard header forwarding. The wizard checks discovery only. A successful check does not verify a provider key or make a billable inference request.

## Credentials and recovery

- Personal settings are stored in `~/.config/rogue-ki/config.json`. Keys are **plaintext**. The extension creates the directory with mode `0700` and writes the file with mode `0600`. Keep it out of version control and shared folders.
- Changing the server clears all keys in the draft. Changing the catalog clears personal provider keys. **Esc** cancels the current step. Choose **Cancel without saving** to discard all changes.
- **Clear credentials** followed by **Save and clear credentials** removes the keys from your personal settings. Revoke a key at its issuer if it should stop working elsewhere.
- Managed installations can supply a `newapi` provider through `~/.config/ki-autoconfig/config.json`. **Restore managed defaults** followed by **Save** returns to that setup and discards personal overrides. A managed key stays in its source file or environment variable.
- The model cache lives in `~/.cache/rogue-ki/models.json`. On network errors or HTTP 5xx at startup, Pi can reuse the last list for the same server, catalog and key. If the model list was reachable, revoked IDs stay excluded. Authentication errors clear the cached list.

### Managed setup

An administrator can supply the server and a reference to a user-specific key. Here is a minimal `~/.config/ki-autoconfig/config.json` for a key supplied through the `NEW_API_KEY` environment variable.

```json
{
  "origin": "https://api.example.org",
  "providers": [
    {
      "name": "newapi",
      "pi": "extension",
      "key_env": "NEW_API_KEY",
      "catalog": "/rogue-ki/catalog"
    }
  ]
}
```

You can use `key_file` to point to a protected file in the user's home directory instead. It takes precedence over `key_env`. Keep this configuration under the control of a trusted administrator or the account owner.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| No models appear | Compare `/v1/models` with the exact IDs in `models`. Check required fields, `harnesses`, and any BYOK labels. |
| Invalid catalog | Check that the URL returns JSON with numeric `version: 1`. Some gateways return an HTML login page with HTTP 200 on unknown paths. |
| HTTP 401 or 403 | Check your New API key and permissions. A separate catalog host never receives that key. |
| Team chat fails | Verify the team route, channel mapping and personal key. A proxy may allow discovery while blocking the team endpoint. |
| The wizard is unavailable | Run `/rogue-ki` in Pi's interactive terminal. For RPC sessions, set up credentials in the terminal first or use managed settings. |

## Development

```sh
npm ci --ignore-scripts
npm run check
```

The tests drive the wizard and run the real Pi CLI against loopback servers with disposable credentials. They exercise the example catalog, model selection, header isolation, redirects and cache behavior.

## Credits

| Role | AI model |
| --- | --- |
| Author | Astra 6.3 |
| Reviewer | Fable 5.2 |

Published by [sumpfgottheit](https://github.com/sumpfgottheit) under the [MIT license](LICENSE).
