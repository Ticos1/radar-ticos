USER_AGENT = "radar-ticos/1.0 (+https://github.com/Ticos1/radar-ticos)"
TIMEOUT = 15


def status_http(e: BaseException) -> int | None:
    """Código HTTP de uma exceção, se houver (sem texto nem URL)."""
    s = getattr(e, "status", None)
    if s is None:
        s = getattr(getattr(e, "response", None), "status_code", None)
    return s if isinstance(s, int) else None
