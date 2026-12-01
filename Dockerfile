FROM node:24.13.1-bookworm-slim AS workspace
WORKDIR /app
RUN npm install --global pnpm@9.15.9
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY . .

FROM workspace AS fork-web
ENV BALLAST_FORK=1
CMD ["pnpm", "dev"]

FROM workspace AS build
RUN pnpm build

FROM build AS demo
CMD ["node", "node_modules/vite/bin/vite.js", "preview", "--host", "0.0.0.0", "--port", "4173", "--strictPort"]
