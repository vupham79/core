"""Pytest fixtures for Signsbeat tests."""

from __future__ import annotations

from collections.abc import Generator
from datetime import timedelta
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from homeassistant.components.signsbeat.api import DailyScore
from homeassistant.components.signsbeat.const import CONF_PAT, DOMAIN
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from tests.common import MockConfigEntry

# ---------------------------------------------------------------------------
# Shared test constants
# ---------------------------------------------------------------------------
MOCK_PAT = "test-pat-super-secret-token-abc123"
# sha256("test-pat-super-secret-token-abc123").hexdigest()[:24]
MOCK_UNIQUE_ID = "70a5c2f76b27f23bfe99a494"

MOCK_DAILY_SCORES_RAW: list[dict[str, Any]] = [
    {"date": "TODAY", "score": 85, "status": "Good"},
    {"date": "YESTERDAY", "score": 72, "status": "Fair"},
]


def _resolve_dates(scores: list[dict[str, Any]]) -> list[DailyScore]:
    """Replace placeholder date strings with real ISO dates."""
    today = dt_util.now().date()
    resolved = []
    for day in scores:
        raw = day["date"]
        if raw == "TODAY":
            date_str = today.isoformat()
        elif raw == "YESTERDAY":
            date_str = (today - timedelta(days=1)).isoformat()
        else:
            date_str = raw
        resolved.append(
            DailyScore(date=date_str, score=day["score"], status=day["status"])
        )
    return resolved


MOCK_SCORES = _resolve_dates(MOCK_DAILY_SCORES_RAW)


@pytest.fixture
def mock_config_entry() -> MockConfigEntry:
    """Return a mocked Signsbeat config entry."""
    return MockConfigEntry(
        title="Signsbeat",
        domain=DOMAIN,
        unique_id=MOCK_UNIQUE_ID,
        data={CONF_PAT: MOCK_PAT},
    )


@pytest.fixture
def mock_signsbeat_api() -> Generator[MagicMock]:
    """Patch SignsbeatApi wherever it is instantiated during integration setup."""
    with patch(
        "homeassistant.components.signsbeat.SignsbeatApi",
        autospec=True,
    ) as api_class_mock:
        instance = api_class_mock.return_value
        instance.async_get_daily_scores = AsyncMock(return_value=MOCK_SCORES)
        yield instance


@pytest.fixture
def mock_setup_entry() -> Generator[AsyncMock]:
    """Override async_setup_entry."""
    with patch(
        "homeassistant.components.signsbeat.async_setup_entry", return_value=True
    ) as mock:
        yield mock


@pytest.fixture
async def init_integration(
    hass: HomeAssistant,
    mock_config_entry: MockConfigEntry,
    mock_signsbeat_api: MagicMock,
) -> MockConfigEntry:
    """Set up the Signsbeat integration for testing."""
    mock_config_entry.add_to_hass(hass)
    await hass.config_entries.async_setup(mock_config_entry.entry_id)
    await hass.async_block_till_done()
    return mock_config_entry
