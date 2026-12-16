FROM node:24-alpine

WORKDIR /app
COPY package.json server.js ./
RUN mkdir /data && chown node:node /data

ENV NODE_ENV=production PORT=3000 DATA_DIR=/data
USER node
VOLUME /data
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/v1/health || exit 1

CMD ["node", "server.js"]
