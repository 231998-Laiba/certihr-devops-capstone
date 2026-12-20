# CertiHR ML service: Python + scikit-learn model served by gunicorn (internal service, port 5000)
FROM python:3.12-slim

# Do not write .pyc files and show Python logs immediately in "docker compose logs"
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MODEL_DIR=/app/models

WORKDIR /app

# Install the pinned libraries first, so this layer is cached when only code changes
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy the service code, the shared feature code, the training script, tests and the trained model
COPY certihr_ml certihr_ml
COPY training training
COPY tests tests
COPY models models
COPY app.py .

# Run as a normal user, not root (safer)
RUN useradd --create-home mluser && chown -R mluser /app
USER mluser

EXPOSE 5000
# Docker marks the container unhealthy if /health stops answering
HEALTHCHECK --interval=20s --timeout=5s --retries=5 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:5000/health', timeout=4)"

# gunicorn = production web server for Python; 2 worker processes
CMD ["gunicorn", "--bind", "0.0.0.0:5000", "--workers", "2", "--timeout", "60", "app:app"]
