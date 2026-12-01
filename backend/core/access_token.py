"""
Dashboard & File Access Tokens
──────────────────────────────
1. Dashboard tokens (`?t=<user_id>.<sig>`): signed, no expiry, HMAC-SHA256
   with domain prefix `"dash:"` so unsubscribe tokens can't be reused here.
2. Private file tokens (`?token=<exp>.<sig>`): short-lived (default 5 min)
   for admin inspection of raw uploaded resumes in Neon `stored_files`.
"""
from __future__ import annotations
import hashlib
import hmac
import time

from core.config import get_settings

settings = get_settings()

_PURPOSE = b"dash:"
_FILE_PURPOSE = b"file:"


def generate_dashboard_token(user_id: str) -> str:
    sig = hmac.new(settings.app_secret_key.encode(), _PURPOSE + user_id.encode(), hashlib.sha256).hexdigest()
    return f"{user_id}.{sig}"


def verify_dashboard_token(token: str) -> str | None:
    """Returns the user_id if the token is valid, else None."""
    try:
        user_id, sig = token.rsplit(".", 1)
    except (ValueError, AttributeError):
        return None
    expected = hmac.new(settings.app_secret_key.encode(), _PURPOSE + user_id.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    return user_id


def generate_file_token(storage_path: str, expires_in_seconds: int = 300) -> str:
    """Generate a short-lived signed token for a private stored file."""
    exp = int(time.time()) + max(1, int(expires_in_seconds))
    payload = f"{storage_path}:{exp}".encode()
    sig = hmac.new(settings.app_secret_key.encode(), _FILE_PURPOSE + payload, hashlib.sha256).hexdigest()
    return f"{exp}.{sig}"


def verify_file_token(storage_path: str, token: str) -> bool:
    """Verify a signed private-file token and enforce expiration."""
    try:
        exp_str, sig = token.split(".", 1)
        exp = int(exp_str)
    except (ValueError, AttributeError):
        return False
    if time.time() > exp:
        return False
    payload = f"{storage_path}:{exp}".encode()
    expected = hmac.new(settings.app_secret_key.encode(), _FILE_PURPOSE + payload, hashlib.sha256).hexdigest()
    return hmac.compare_digest(sig, expected)
