# Navion Character Publisher

Cloudflare Worker endpoint for publishing character data and uploaded media to the public GitHub Pages repository.

## Required Worker secrets / variables

Set these in Cloudflare Worker → Settings → Variables and Secrets:

- Secret `ADMIN_PASSWORD`: a new, unique publication password. Do not reuse the visible author-archive password.
- Secret `SESSION_SECRET`: a long random secret (at least 32 characters).
- Secret `GITHUB_TOKEN`: fine-grained GitHub token restricted to repository `ReinArg/-Navion`, with Contents: Read and write.
- Variable `GITHUB_OWNER`: `ReinArg`
- Variable `GITHUB_REPO`: `-Navion`
- Variable `GITHUB_BRANCH`: `main`
- Variable `ALLOWED_ORIGIN`: `https://reinarg.github.io`

Deploy this Worker with entrypoint `publisher.js`. After deployment, test `GET /health`.

The frontend must use the deployed Worker URL and call `POST /login` before `POST /publish`. Do not put GitHub tokens in the website source.

Media uploads are restricted to `images/` and `music/`, with a 6 MiB per-file limit. This Worker publishes the character JSON after media uploads. GitHub Pages will then rebuild from the main branch.
