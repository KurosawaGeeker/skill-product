# Skill Agent App Template

Reusable single-page Agent App template: a clean GitHub-style Composer backed by a published Mosoo Agent.

The current instance wraps [book-to-skill](https://github.com/virgiliojr94/book-to-skill). The Worker reads [`skill-app.config.json`](./skill-app.config.json), then fetches the target repository's GitHub metadata, README badges, and logo at page render time. The frontend does not contain skill-specific repository labels or assets.

The complete product prompt, UI contract, replacement checklist, and Mosoo boundary are documented in [`TEMPLATE.md`](./TEMPLATE.md).

## Local development

The Worker expects a Mosoo bound Agent URL for text-only calls, or the full Public Thread API values for file and image uploads:

```sh
cp .env.example .env
npm install
npm run dev
```

Never commit the token. The browser only calls the local Worker endpoint.

## Mosoo deployment

`.mosoo.toml` binds the published Agent as the generic `MOSOO_AGENT_URL`. To wrap another Skill, replace the repository and Agent binding values described in [`TEMPLATE.md`](./TEMPLATE.md); the Worker UI stays unchanged.
