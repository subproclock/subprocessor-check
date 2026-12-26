FROM node:20-alpine
WORKDIR /app
COPY --chown=node:node package.json ./
COPY --chown=node:node src/ ./src/
USER node
CMD ["node", "src/mcp-stdio.mjs"]
