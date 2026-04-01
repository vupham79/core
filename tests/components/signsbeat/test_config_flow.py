"""Tests for the Signsbeat config flow (PAT authentication)."""

from __future__ import annotations

from unittest.mock import AsyncMock, patch

from homeassistant.components.signsbeat.const import CONF_PAT, DOMAIN
from homeassistant.components.signsbeat.exceptions import (
    SignsbeatApiException,
    SignsbeatAuthException,
)
from homeassistant.config_entries import SOURCE_REAUTH, SOURCE_USER
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType

from .conftest import MOCK_PAT, MOCK_UNIQUE_ID

from tests.common import MockConfigEntry

# ---------------------------------------------------------------------------
# Happy path
# ---------------------------------------------------------------------------


async def test_full_pat_flow(
    hass: HomeAssistant,
    mock_setup_entry: AsyncMock,
) -> None:
    """Test a successful PAT config flow produces a config entry."""
    with patch(
        "homeassistant.components.signsbeat.config_flow._async_validate_pat",
        return_value=None,
    ):
        result = await hass.config_entries.flow.async_init(
            DOMAIN, context={"source": SOURCE_USER}
        )

        assert result["type"] == FlowResultType.FORM
        assert result["step_id"] == "user"

        result = await hass.config_entries.flow.async_configure(
            result["flow_id"], user_input={CONF_PAT: MOCK_PAT}
        )

    assert result["type"] == FlowResultType.CREATE_ENTRY
    assert result["title"] == "Signsbeat"
    assert result["data"][CONF_PAT] == MOCK_PAT


# ---------------------------------------------------------------------------
# Error cases
# ---------------------------------------------------------------------------


async def test_invalid_auth_shows_error(
    hass: HomeAssistant,
    mock_setup_entry: AsyncMock,
) -> None:
    """Test that an invalid PAT surfaces the invalid_auth error on the form."""
    with patch(
        "homeassistant.components.signsbeat.config_flow._async_validate_pat",
        side_effect=SignsbeatAuthException("bad token"),
    ):
        result = await hass.config_entries.flow.async_init(
            DOMAIN, context={"source": SOURCE_USER}
        )
        result = await hass.config_entries.flow.async_configure(
            result["flow_id"], user_input={CONF_PAT: "bad-token"}
        )

    assert result["type"] == FlowResultType.FORM
    assert result["errors"][CONF_PAT] == "invalid_auth"


async def test_cannot_connect_shows_error(
    hass: HomeAssistant,
    mock_setup_entry: AsyncMock,
) -> None:
    """Test that a network failure surfaces the cannot_connect error."""
    with patch(
        "homeassistant.components.signsbeat.config_flow._async_validate_pat",
        side_effect=SignsbeatApiException("timeout"),
    ):
        result = await hass.config_entries.flow.async_init(
            DOMAIN, context={"source": SOURCE_USER}
        )
        result = await hass.config_entries.flow.async_configure(
            result["flow_id"], user_input={CONF_PAT: MOCK_PAT}
        )

    assert result["type"] == FlowResultType.FORM
    assert result["errors"][CONF_PAT] == "cannot_connect"


# ---------------------------------------------------------------------------
# Duplicate entry
# ---------------------------------------------------------------------------


async def test_duplicate_entry_aborted(
    hass: HomeAssistant,
    mock_setup_entry: AsyncMock,
) -> None:
    """Test that a second config flow for the same PAT is aborted."""
    existing = MockConfigEntry(
        domain=DOMAIN,
        unique_id=MOCK_UNIQUE_ID,
        data={CONF_PAT: MOCK_PAT},
    )
    existing.add_to_hass(hass)

    with patch(
        "homeassistant.components.signsbeat.config_flow._async_validate_pat",
        return_value=None,
    ):
        result = await hass.config_entries.flow.async_init(
            DOMAIN, context={"source": SOURCE_USER}
        )
        result = await hass.config_entries.flow.async_configure(
            result["flow_id"], user_input={CONF_PAT: MOCK_PAT}
        )

    assert result["type"] == FlowResultType.ABORT
    assert result["reason"] == "already_configured"


# ---------------------------------------------------------------------------
# Re-authentication
# ---------------------------------------------------------------------------


async def test_reauth_happy_path(
    hass: HomeAssistant,
    mock_config_entry: MockConfigEntry,
    mock_setup_entry: AsyncMock,
) -> None:
    """Test successful re-auth updates the PAT and reloads the entry."""
    mock_config_entry.add_to_hass(hass)
    new_pat = "brand-new-pat-token-xyz789"

    with patch(
        "homeassistant.components.signsbeat.config_flow._async_validate_pat",
        return_value=None,
    ):
        result = await hass.config_entries.flow.async_init(
            DOMAIN,
            context={
                "source": SOURCE_REAUTH,
                "entry_id": mock_config_entry.entry_id,
            },
            data=mock_config_entry.data,
        )
        assert result["step_id"] == "reauth_confirm"

        result = await hass.config_entries.flow.async_configure(
            result["flow_id"], user_input={CONF_PAT: new_pat}
        )

    assert result["type"] == FlowResultType.ABORT
    assert result["reason"] == "reauth_successful"
    assert mock_config_entry.data[CONF_PAT] == new_pat
