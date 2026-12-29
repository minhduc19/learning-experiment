from fastapi import FastAPI
from fastapi.openapi.docs import get_swagger_ui_html

from app.booking import router as booking_router

app = FastAPI(title="Booking management API")


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/openapi.json", include_in_schema=False)
def api_schema():
    return app.openapi()


@app.get("/api/docs", include_in_schema=False)
def api_documentation():
    return get_swagger_ui_html(
        openapi_url="/api/openapi.json", title="Booking management API — Documentation"
    )


# Legacy paths retain API compatibility; namespaced paths work through the web proxy.
app.include_router(booking_router, prefix="/api/booking")
app.include_router(booking_router, include_in_schema=False)
