FROM python:3.11-slim

WORKDIR /app

COPY pyproject.toml README.md ./
COPY src ./src
COPY locales ./locales

RUN pip install --no-cache-dir .

ENV LOCALES_DIR=/app/locales
CMD ["python", "-m", "chatty_telegram"]
