FROM node:26.15.0-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f AS base
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

FROM base AS build
COPY package.json package-lock.json ./
RUN if [ "$(npm -v)" != "12.2.3" ]; then npm install --global npm@12.2.3; fi \
    && test "$(node -v)" = v26.15.0 && test "$(npm -v)" = 12.2.3 \
    && npm ci --include=optional --no-audit --no-fund
COPY . .
RUN mkdir -p public && npm run build \
    && npm prune --omit=dev --include=optional --no-audit --no-fund

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
COPY --from=build /app/package.json /app/next.config.ts ./
COPY --from=build /app/lib/security-headers.ts ./lib/
COPY --from=build /app/deploy/nas/start.sh /usr/local/bin/blog-dsm-start.sh
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/public ./public
COPY --from=build --chown=node:node /app/.next ./.next
RUN mkdir -p data content/posts logs public/uploads \
    && chown node:node data content/posts logs public/uploads
USER node
EXPOSE 65002
CMD ["sh", "/usr/local/bin/blog-dsm-start.sh"]
