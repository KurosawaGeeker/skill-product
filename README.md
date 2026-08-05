# Book to Skill

The online version of [book-to-skill](https://github.com/virgiliojr94/book-to-skill), powered by [Mosoo](https://mosoo.ai).

This repository keeps the source skill in [`book-to-skill/`](./book-to-skill/). The deployed Mosoo Agent uses the same `SKILL.md` and supporting files.

## Local development

The Worker expects a Mosoo bound Agent URL for text-only calls, or the full Public Thread API values for file and image uploads:

```sh
cp .env.example .env
npm install
npm run dev
```

Never commit the token. The browser only calls the local Worker endpoint.

## Mosoo deployment

`.mosoo.toml` binds the published `book-to-skill` Agent as `MOSOO_AGENT_BOOK_TO_SKILL_URL`. Deploy from the public repository's default branch with the latest Mosoo CLI.

