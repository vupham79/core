"""Tests for the Signsbeat sensor platform."""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock

import pytest

from homeassistant.components.signsbeat.api import DailyScore
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from tests.common import MockConfigEntry


@pytest.mark.usefixtures("init_integration")
async def test_sensor_states(
    hass: HomeAssistant,
    mock_config_entry: MockConfigEntry,
) -> None:
    """Test that the score and status sensors are created with today's values."""
    score_state = hass.states.get("sensor.signsbeat_health_score")
    assert score_state is not None
    assert score_state.state == "85"

    status_state = hass.states.get("sensor.signsbeat_health_status")
    assert status_state is not None
    assert status_state.state == "Good"


@pytest.mark.usefixtures("init_integration")
async def test_monthly_scores_attribute(
    hass: HomeAssistant,
    mock_config_entry: MockConfigEntry,
) -> None:
    """Test that the score sensor exposes a monthly_scores attribute."""
    state = hass.states.get("sensor.signsbeat_health_score")
    assert state is not None
    monthly = state.attributes.get("monthly_scores")
    assert isinstance(monthly, dict)
    # Today's score should be in the dict
    today = dt_util.now().date().isoformat()
    assert monthly.get(today) == 85


@pytest.mark.usefixtures("init_integration")
async def test_status_sensor_has_no_monthly_scores(
    hass: HomeAssistant,
    mock_config_entry: MockConfigEntry,
) -> None:
    """Test that the status sensor does NOT expose monthly_scores."""
    state = hass.states.get("sensor.signsbeat_health_status")
    assert state is not None
    assert "monthly_scores" not in state.attributes


@pytest.mark.usefixtures("init_integration")
async def test_sensor_shows_most_recent_when_no_today_data(
    hass: HomeAssistant,
    mock_config_entry: MockConfigEntry,
    mock_signsbeat_api: MagicMock,
) -> None:
    """Test sensors fall back to the most recent past score when today has no data."""
    # Only provide an old date — today won't match, so fallback kicks in
    mock_signsbeat_api.async_get_daily_scores = AsyncMock(
        return_value=[DailyScore(date="2000-01-01", score=50, status="Fair")]
    )

    coordinator = mock_config_entry.runtime_data.coordinator
    await coordinator.async_refresh()
    await hass.async_block_till_done()

    # Should show the most recent past score, not unknown
    state = hass.states.get("sensor.signsbeat_health_score")
    assert state is not None
    assert state.state == "50"

    state = hass.states.get("sensor.signsbeat_health_status")
    assert state is not None
    assert state.state == "Fair"
