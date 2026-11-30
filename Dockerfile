# One container: builds the frontend, then runs the Node server, which serves it and the API.
# Used by the Hugging Face Space (see .github/workflows/huggingface.yml); works on any Docker host.
FROM node:24-slim

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
# Typechecking runs in the commit gate; here only the bundle is needed.
RUN npx vp build && npm prune --omit=dev

# Hugging Face runs the container as uid 1000 (the image's `node` user); data/ is the server's cache.
RUN mkdir -p data && chown -R node:node /app
USER node

ENV NODE_ENV=production PORT=7860
EXPOSE 7860
CMD ["node", "server/index.ts"]
