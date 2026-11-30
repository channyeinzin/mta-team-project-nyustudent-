from unittest.mock import patch

import nyc_boundary


def test_polygon_excludes_outside_and_holes():
    ring = [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]]
    hole = [[3, 3], [3, 5], [5, 5], [5, 3], [3, 3]]
    parts = (((0, 0, 10, 10), [ring, hole]),)
    with patch.object(nyc_boundary, "_cache", (0, parts)), patch.object(nyc_boundary, "polygons", return_value=parts):
        nyc_boundary._contains.cache_clear()
        try:
            assert nyc_boundary.contains(1, 1)
            assert not nyc_boundary.contains(4, 4)
            assert not nyc_boundary.contains(11, 1)
        finally:
            nyc_boundary._contains.cache_clear()
