# Open the AI chat

The page works without this. The chat needs a small server that keeps your API key secret and
counts questions. It runs as a Cloudflare Worker.

## Set up once

1. In the [Claude Console](https://platform.claude.com), create an API key and set a low monthly
   spend limit.
2. Create a [Cloudflare](https://dash.cloudflare.com/sign-up) account and install
   [Node.js](https://nodejs.org).
3. In a terminal:

   ```
   cd worker
   npm install
   npx wrangler login
   npx wrangler deploy
   npx wrangler secret put ANTHROPIC_API_KEY
   npx wrangler secret put ACCESS_CODES
   ```

   The last two commands ask for a value. Paste the key there, never into a file or a chat.
4. `deploy` prints an address ending in `workers.dev`. Put it in `api` in `site/config.js`, without
   a slash at the end, and push.

## Give someone more questions

`ACCESS_CODES` is a list of codes, each with its number of questions, such as
`long-random-code-1:20,long-random-code-2:50`. To add one, run the `secret put` command again with
the whole list. Use long random codes.

## Limits that protect your budget

| Limit | Value | Where |
|---|---|---|
| Free questions per visitor | 3, for good | `FREE_QUESTIONS` in `worker/wrangler.jsonc` |
| All questions together, codes included | 100 a month | `MONTHLY_QUESTIONS` |
| Question length | 400 characters | `worker/src/index.js` |

A visitor is an internet address, so people who share one (an office, for example) share the three
questions. The address is stored only as a salted hash. Changing the API key resets the counts.

The model is `MODEL` in `worker/wrangler.jsonc`.
