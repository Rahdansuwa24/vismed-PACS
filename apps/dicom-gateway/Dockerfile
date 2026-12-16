FROM node:24-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg dcmtk python3 python3-venv git ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node /var/lib/orthanc/worklists /opt/dicom-mcp

COPY --from=ghcr.io/astral-sh/uv:0.9.18 /uv /usr/local/bin/uv
WORKDIR /app
COPY requirements.txt ./
RUN python3 -m venv /opt/venv && /opt/venv/bin/pip install --no-cache-dir -r requirements.txt
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY app.js ./
COPY routes/ routes/
COPY services/ services/
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh && chmod 755 /usr/local/bin/docker-entrypoint.sh

USER node
WORKDIR /opt/dicom-mcp
RUN git clone https://github.com/Rahdansuwa24/dicom-mcp . \
    && git checkout --detach faa67855715fd3d97c96db8bd3e1309a17fb52e5 \
    && uv python install 3.12 \
    && uv python pin 3.12 \
    && uv sync --frozen --no-dev \
    && uv run --offline --no-sync dicom-mcp --help > /dev/null

WORKDIR /app
EXPOSE 4000
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "app.js"]
