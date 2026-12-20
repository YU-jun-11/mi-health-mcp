"""Outbound network boundary and safe diagnostics for Xiaomi cloud access."""

import httpx

REGIONS = frozenset({"cn", "ru", "de", "i2", "sg", "us"})
ALLOWED_HOSTS = frozenset({
    "account.xiaomi.com", "sgp.account.xiaomi.com", "us.account.xiaomi.com",
    "de.account.xiaomi.com", "ru.account.xiaomi.com", "i2.account.xiaomi.com",
    "sts.api.io.mi.com", "sts-hlth.io.mi.com", "hlth.io.mi.com",
    *(f"{region}.hlth.io.mi.com" for region in REGIONS),
})


def validate_region(region: str) -> str:
    if region not in REGIONS and region != "":
        raise ValueError("Unsupported Xiaomi region")
    return region


def validate_xiaomi_url(value: str | httpx.URL) -> httpx.URL:
    url = httpx.URL(value)
    host = url.host or ""
    allowed = (
        host in ALLOWED_HOSTS
        or host.endswith(".account.xiaomi.com")
        or host.endswith(".hlth.io.mi.com")
        or host.endswith(".api.io.mi.com")
    )
    if (url.scheme != "https" or not allowed
            or url.port not in (None, 443) or url.userinfo or url.fragment):
        # Do not echo URLs: authentication query strings contain sensitive tickets.
        raise ValueError("Outbound URL is outside the Xiaomi HTTPS allowlist")
    return url


async def check_outbound_request(request: httpx.Request) -> None:
    validate_xiaomi_url(request.url)


def health_base_url(region: str) -> str:
    validate_region(region)
    return "https://hlth.io.mi.com" if region in ("", "cn") else f"https://{region}.hlth.io.mi.com"


def safe_error(exc: Exception) -> str:
    """Return useful error type/status without upstream URLs, bodies or secrets."""
    if isinstance(exc, httpx.HTTPStatusError):
        return f"Xiaomi HTTP error ({exc.response.status_code})"
    return type(exc).__name__
