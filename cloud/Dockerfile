FROM oven/bun:1.3.11
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY handler.ts google.ts index.ts auth-handoff.ts brand.ts fit-profile.ts mcp.ts oauth.ts oauth-store.ts remote-routes.ts ./
USER bun
ENV NODE_ENV=production
EXPOSE 8080
CMD ["bun", "run", "index.ts"]
