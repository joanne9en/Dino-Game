FROM python:3.13-slim
WORKDIR /app
COPY backend/requirements.txt backend/
RUN pip install --no-cache-dir --index-url https://pypi.org/simple -r backend/requirements.txt
COPY backend/main.py backend/rooms.py backend/records.py backend/dino.py backend/
CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8000"]
