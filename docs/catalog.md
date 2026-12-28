# Set up the model catalog

This guide is for the person running the gateway. If you have an account and want to use a model, follow [the Pi setup instructions](../README.md#connect-to-new-api).

Pi combines two responses by model ID.

| Request | What Pi learns |
| --- | --- |
| `GET /v1/models` | Which model IDs this user's New API key can access |
| `GET /rogue-ki/catalog` | How each model works and whether it needs a personal key |

Pi lists a model only if its ID appears in both responses and the profile is usable. Adding a name to the catalog cannot grant access.

## Start with one regular model

Suppose New API returns `{"data":[{"id":"atlas-chat"}]}`. Serve this JSON at `https://api.example.org/rogue-ki/catalog` with content type `application/json`.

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

Replace `atlas-chat` with the exact ID returned by your server. Keep any slashes in the ID. Run `/reload` in Pi. The example appears as `newapi/atlas-chat`.

A static file works. You can also generate the response from your own model registry. The extension does not install a server.

## Add a BYOK model

The [complete example](../examples/catalog.json) adds Orion Vision to Atlas Chat. Two fields connect the wizard to the gateway.

- `"byok": "orion"` tells Pi to offer **Personal key for orion**. The value is a label, never a secret. Models with the same label use the same personal key.
- `"routes": { "team/orion": "internal" }` tells Pi that this model uses the team endpoint. The catalog must be served from the same origin as New API.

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

## How the gateway uses both keys

For a regular model, Pi sends a chat request to `/v1/chat/completions`. New API authenticates the user and supplies the channel's configured provider key.

Pi sends BYOK requests to `/team/v1`. The separate path lets your proxy apply rules specifically to requests that carry a personal key.

For Orion, Pi sends a request to the same server with two headers. The values below are placeholders.

```http
POST /team/v1/chat/completions HTTP/1.1
Host: api.example.org
Authorization: Bearer <user-new-api-key>
X-Office-Inference: Bearer <user-orion-key>
```

1. Configure your reverse proxy to forward `/team/v1/chat/completions` to New API's `/v1/chat/completions`. Preserve both headers and exclude them from logs.
2. In New API, assign `team/orion` to a dedicated OpenAI-compatible channel for Orion. Only users with access to that channel should see the model.
3. On that channel, set the following **header override**.

   ```json
   {
     "Authorization": "{client_header:X-Office-Inference}"
   }
   ```

New API checks the New API key in `Authorization`. When it calls Orion, the override replaces that header with the value from `X-Office-Inference`. Orion receives the user's Orion key.

### Check the channel before enabling it

- Enter a placeholder in the BYOK channel's key field. With the override above, New API v1.0.0-rc.53 forwards the personal key. If the header is missing, it sends no authorization to the provider. We verified this with an OpenAI-compatible test endpoint.
- Do not configure a shared fallback key.
- Give each BYOK model ID a single destination. A second channel for the same ID could receive a request intended for the first.
- Avoid wildcard header forwarding (`"*"`). It can expose a personal key to an unintended provider.
- Exclude both headers from proxy and application logs.
- Test with two accounts. Check that the provider attributes each request to the correct account and rejects a missing key.

## Catalog field reference

| Top-level field | Meaning |
| --- | --- |
| `version` | Required. The number `1`. |
| `models` | Required. An object keyed by the exact model IDs from New API. |
| `routes` | Required for BYOK entries, which must map to `internal`. Pi ignores `routes` for all other models. |
| `missing` | Optional list of IDs without complete profiles. Pi skips models without a usable profile. |
| `generated_at` | Optional Unix timestamp in seconds for dynamic catalogs. |

| Field inside each model | Required | Meaning |
| --- | --- | --- |
| `display_name` | Yes | Printable name, 1–128 characters. |
| `context_window` | Yes | Total context size in tokens. |
| `max_tokens` | Yes | Maximum output tokens. Both limits must be positive integers, with `max_tokens` smaller than `context_window`. |
| `input` | Yes | `["text"]` or `["text", "image"]`. |
| `reasoning` | Yes | `[]` disables reasoning. `["unspecified"]` uses Pi defaults. Otherwise list supported levels from `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`. |
| `cost` | No | Input and output prices in USD per million tokens. Pi displays zero for missing or non-USD prices and for cache rates. This does not determine actual charges. |
| `harnesses` | No | Omit for Pi or include `"pi"` in the array. Other profiles are skipped. |
| `byok` | No | Personal key label. Start with a lowercase ASCII letter. Use lowercase letters, digits or hyphens, up to 32 characters total. |

## Catalog location and access

Use a path beginning with `/` or a full HTTPS URL. Pi sends the New API key to the catalog only if its scheme, host and port match the New API server. A separate catalog host must allow anonymous reads. Keep sensitive model names out of public catalogs. BYOK entries from other hosts are ignored.

HTTP is allowed only on loopback. URLs cannot contain credentials, query strings or fragments. Pi rejects redirects during discovery.

## Managed settings

The wizard requires an interactive Pi terminal. For RPC sessions, configure the user's account in a terminal first or supply managed settings.

An administrator can provide `~/.config/ki-autoconfig/config.json` with a reference to a user-specific key.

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

Pi reads `NEW_API_KEY` from its environment. A protected file specified by `key_file` takes precedence. Keep this configuration under the control of a trusted administrator or the account owner.
