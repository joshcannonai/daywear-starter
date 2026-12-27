# Repository and hosting decision

Use a native **Cursor Origin** repository for this new project, matching the product owner's preference. Keep ordinary Git locally so the repository remains portable. Origin is early beta and supports repository hosting, Git push/pull, pull requests and Cursor integrations. No GitHub mirror is required for this prototype. [Origin documentation](https://cursor.com/docs/origin), [repository creation](https://cursor.com/docs/origin/create-repository).

Current setup: the local Git repository exists and the Origin CLI is installed and authenticated. Remote repository creation is blocked: the connected account has no Origin namespace and the codebase UI displays “Upgrade to use Origin.” No plan upgrade, namespace claim, GitHub substitution, remote repository or push has been performed. Resolve the account/plan choice before creating the remote.

Use **Vercel** for the first static demo. The CLI deploys the checked local branch independently of its Git host; do not assume native Origin-to-Vercel automatic deploys have been configured. The present build has no server secrets, OAuth session, private uploads, or database.

If real video processing is implemented, evaluate a **Railway worker** for FFmpeg and long-running jobs, backed by durable job state and private object storage. Keep request handling and media processing separate. Do not provision a worker or database merely to host the click-through prototype.

## Local workflow

```sh
bun install --frozen-lockfile
bun run prototype
# http://127.0.0.1:5176/?variant=A (also B and C)
bun test
VITE_APP_MODE=demo bun run build
```

The experiment branch is `prototype/product-directions`. A, B and C coexist on the same route. The design selector is visible during development and explicit `VITE_APP_MODE=demo` builds; other builds omit it. A hidden selector does not turn this code into a live product.

Vercel's checked-in configuration explicitly produces a demo build. When a real application exists, replace that configuration deliberately rather than silently enabling production features in the prototype.

## Launch boundaries

- No main-branch promotion until the product owner selects a direction.
- No live upload, scraping, account linking, calendar access, or generation purchase occurs in the demo.
- Hosted ChatGPT sign-in needs partner approval and a server-side implementation. See `chatgpt-integration-research.md`.
- Real data migrations are independent of disposable demo resets.
- Keep local QA screenshots and private activity receipts outside the repository.
