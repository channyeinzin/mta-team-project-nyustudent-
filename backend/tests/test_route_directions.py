from unittest.mock import Mock, patch

import pytest
import routing


@pytest.mark.parametrize("profile", ["foot-walking", "driving-car"])
def test_route_geometry_and_walking_instructions(profile, monkeypatch):
    monkeypatch.setenv("ORS_API_KEY", "test")
    coordinates = [[-73.99, 40.75], [-73.98, 40.76]]
    response = Mock()
    response.json.return_value = {
        "metadata": {"timestamp": 1234000},
        "features": [{
            "geometry": {"type": "LineString", "coordinates": coordinates},
            "properties": {
                "summary": {"distance": 1400, "duration": 900},
                "segments": [{"steps": [
                    {"instruction": "Turn left after the library", "distance": 250},
                    {"instruction": "Arrive at your destination", "distance": 0},
                ]}],
            },
        }],
    }
    start, end = [{"lon": lon, "lat": lat} for lon, lat in coordinates]
    with patch("routing.requests.post", return_value=response) as post:
        result = routing.get_route(start, end, profile)
    assert result["coordinates"] == coordinates
    assert post.call_args.kwargs["json"]["instructions"] == (profile == "foot-walking")
    if profile == "foot-walking":
        assert result["steps"] == [
            {"instruction": "Turn left after the library", "distance_m": 250},
            {"instruction": "Arrive at your destination", "distance_m": 0},
        ]
