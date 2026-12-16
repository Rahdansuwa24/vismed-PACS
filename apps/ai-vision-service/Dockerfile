FROM python:3.11-slim

WORKDIR /app
RUN groupadd -g 1000 vision && useradd -m -u 1000 -g vision vision
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY app_inference.py check_models.py verify_all_models.py ./
COPY config/ config/
ENV VISION_MODEL_DIR=/app/models
USER vision
EXPOSE 5000
CMD ["uvicorn", "app_inference:app", "--host", "0.0.0.0", "--port", "5000"]
