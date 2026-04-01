"""The Signsbeat integration."""

from datetime import date, timedelta
from os import path
from pathlib import Path
import shutil

from homeassistant.components.frontend import (
    add_extra_js_url,
    async_register_built_in_panel,
    async_remove_panel,
    remove_extra_js_url,
)
from homeassistant.components.http import StaticPathConfig
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed, ConfigEntryNotReady
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType
from homeassistant.util import slugify

from .api import SignsbeatApi
from .const import CONF_PAT
from .coordinator import SignsbeatConfigEntry, SignsbeatCoordinator, SignsbeatData
from .exceptions import SignsbeatApiException, SignsbeatAuthException

PLATFORMS: list[Platform] = [Platform.CALENDAR, Platform.SENSOR]

CONFIG_SCHEMA = cv.config_entry_only_config_schema("signsbeat")

_PANEL_URL = "signsbeat"

# URL path under which HA will serve the calendar card JS file
_CARD_URL = "/signsbeat/signsbeat_calendar.js"
_CARD_PATH = path.join(path.dirname(__file__), "www", "signsbeat_calendar.js")


def _seed_brand_cache(brands_cache_dir: Path, brand_src: Path) -> None:
    """Copy brand images into the brands cache so the UI can serve them."""
    dest = brands_cache_dir / "integrations" / "signsbeat"
    dest.mkdir(parents=True, exist_ok=True)
    for img in brand_src.glob("*.png"):
        shutil.copy2(img, dest / img.name)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register the Signsbeat custom Lovelace card static file path."""
    await hass.http.async_register_static_paths(
        [StaticPathConfig(_CARD_URL, _CARD_PATH, cache_headers=False)]
    )

    brand_src = Path(__file__).parent / "brand"
    brands_cache_dir = Path(hass.config.cache_path("brands"))
    await hass.async_add_executor_job(_seed_brand_cache, brands_cache_dir, brand_src)

    return True


async def async_setup_entry(hass: HomeAssistant, entry: SignsbeatConfigEntry) -> bool:
    """Set up Signsbeat from a config entry."""
    api = SignsbeatApi(hass, entry.data[CONF_PAT])

    # Quickly validate the token before committing to a full coordinator setup.
    today = date.today()
    start = (today - timedelta(days=6)).isoformat()
    end = today.isoformat()
    try:
        await api.async_get_daily_scores(start, end)
    except SignsbeatAuthException as err:
        raise ConfigEntryAuthFailed from err
    except SignsbeatApiException as err:
        raise ConfigEntryNotReady from err

    coordinator = SignsbeatCoordinator(hass, entry, api)
    await coordinator.async_config_entry_first_refresh()

    entry.runtime_data = SignsbeatData(api=api, coordinator=coordinator)

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)

    # Derive the calendar entity ID and register a dedicated sidebar panel.
    # update=True prevents ValueError if the entry is reloaded.
    # Inject the custom card JS now that an entry is active.
    _js_url = f"{_CARD_URL}?v=6"
    add_extra_js_url(hass, _js_url)

    calendar_entity_id = f"calendar.{slugify(entry.title)}_health_scores"
    async_register_built_in_panel(
        hass,
        component_name="custom",
        sidebar_title="Signsbeat",
        sidebar_icon="mdi:heart-pulse",
        frontend_url_path=_PANEL_URL,
        config={
            "_panel_custom": {
                "name": "signsbeat-panel",
                "module_url": _js_url,
            },
            "calendar_entity": calendar_entity_id,
        },
        update=True,
    )

    def _cleanup() -> None:
        """Remove the sidebar panel and deregister the JS resource."""
        remove_extra_js_url(hass, _js_url)
        async_remove_panel(hass, _PANEL_URL)

    entry.async_on_unload(_cleanup)

    return True


async def async_unload_entry(hass: HomeAssistant, entry: SignsbeatConfigEntry) -> bool:
    """Unload a Signsbeat config entry."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
