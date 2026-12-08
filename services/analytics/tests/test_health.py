from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)

def test_health_endpoint_reports_service_status() -> None:
    response = client.get('/healthz')

    assert response.status_code == 200
    payload = response.json()
    assert payload['service'] == 'edusphere-analytics'
    assert payload['status'] == 'ok'
    assert 'timestamp' in payload
