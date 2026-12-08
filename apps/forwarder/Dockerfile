FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

RUN groupadd --gid 1000 appuser \
    && useradd --uid 1000 --gid 1000 --create-home --shell /bin/bash appuser

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY forwarder.py .

RUN mkdir -p /data/edan_incoming \
    && chown -R 1000:1000 /app /data/edan_incoming

USER 1000:1000

EXPOSE 2121 60000-60010

CMD ["python", "forwarder.py"]
