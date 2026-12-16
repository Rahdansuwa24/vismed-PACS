FROM node:24-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY app.js ./
COPY bin/ ./bin/
COPY config/ ./config/
COPY db/ ./db/
COPY controllers/ ./controllers/
COPY middleware/ ./middleware/
COPY routes/ ./routes/
COPY services/ ./services/
COPY utils/ ./utils/

RUN mkdir -p /app/tmp/ecg /app/tmp/mwl && chown -R node:node /app/tmp
USER node

EXPOSE 3000
CMD ["node", "bin/www"]
