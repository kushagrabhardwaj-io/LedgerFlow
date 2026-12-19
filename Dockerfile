FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    ENV=production \
    FORCE_HTTPS=true \
    COOKIE_SECURE=true \
    PORT=8000

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements.txt

COPY backend ./backend
COPY frontend ./frontend
COPY sample_data ./sample_data

RUN useradd --create-home --shell /usr/sbin/nologin ledgerflow && \
    mkdir -p /app/data && \
    chown -R ledgerflow:ledgerflow /app/data

USER ledgerflow

EXPOSE 8000

CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips=*"]
