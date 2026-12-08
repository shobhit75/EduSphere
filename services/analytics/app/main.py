from datetime import datetime, timezone

from fastapi import FastAPI

app = FastAPI(
    title="EduSphere Learning Processing Service",
    description="Bounded grading utilities and learning analytics for EduSphere.",
    version="0.1.0",
)


@app.get("/healthz")
def health_check() -> dict[str, str]:
    return {
        "service": "edusphere-analytics",
        "status": "ok",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
