"""Request dependencies: database session, current user, role checks, audit helper."""

from __future__ import annotations

import ipaddress
from collections.abc import Callable

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from conexus.config import get_settings
from conexus.db import get_db
from conexus.errors import AppError, forbidden
from conexus.models import AuditEvent, User
from conexus.services.accounts import user_for_session

ROLE_RANK = {"student": 0, "organizer": 1, "moderator": 2, "admin": 3}


def optional_user(request: Request, db: Session = Depends(get_db)) -> User | None:
    token = request.cookies.get(get_settings().session_cookie_name)
    if not token:
        return None
    return user_for_session(db, token)


def current_user(user: User | None = Depends(optional_user)) -> User:
    if user is None:
        raise AppError(401, "unauthorized", "Vui lòng đăng nhập.")
    return user


def verification_pending(user: User) -> bool:
    """Whether this account must still confirm its e-mail before the gated actions (email_verification_required)."""
    return get_settings().email_verification_required and user.email_verified_at is None


def verified_user(user: User = Depends(current_user)) -> User:
    if verification_pending(user):
        raise AppError(403, "email_unverified", "Vui lòng xác nhận email trước khi thực hiện thao tác này.")
    return user


STAFF = "moderator"  # the lowest role that may use the admin portal


def optional_staff(request: Request, db: Session = Depends(get_db)) -> User | None:
    """The staff member signed in to the admin portal: a live session of the staff realm, from the portal's own cookie,
    whose account still holds a staff role. Never the site session, whoever it belongs to."""
    token = request.cookies.get(get_settings().staff_session_cookie_name)
    if not token:
        return None
    user = user_for_session(db, token, realm="staff")
    return user if user is not None and ROLE_RANK[user.role] >= ROLE_RANK[STAFF] else None


def require_role(minimum: str) -> Callable[[User], User]:
    """Admin API guard: the portal's staff session, at least `minimum`. A site session is not accepted."""
    if ROLE_RANK[minimum] < ROLE_RANK[STAFF]:
        raise ValueError("require_role is for staff roles")

    def dep(user: User | None = Depends(optional_staff)) -> User:
        if user is None:
            raise AppError(401, "unauthorized", "Vui lòng đăng nhập trang quản trị.")
        if ROLE_RANK[user.role] < ROLE_RANK[minimum]:
            raise forbidden()
        return user

    return dep


def audit(
    db: Session,
    request: Request | None,
    actor: User | None,
    action: str,
    target_type: str,
    target_id: str | None,
    data: dict | None = None,
) -> None:
    ip = None
    if request is not None and request.client:
        try:
            ip = str(ipaddress.ip_address(request.client.host))
        except ValueError:
            ip = None
    db.add(
        AuditEvent(
            actor_id=actor.id if actor else None,
            action=action,
            target_type=target_type,
            target_id=target_id,
            data=data or {},
            ip=ip,
        )
    )


def client_key(request: Request) -> str:
    peer = request.client.host if request.client else None
    try:
        address = ipaddress.ip_address(peer or "")
    except ValueError:
        return "unknown"
    if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped:
        address = address.ipv4_mapped
    if any(address in network for network in get_settings().trusted_ingress_networks):
        values = request.headers.getlist("x-real-ip")
        if len(values) == 1 and "%" not in values[0]:
            try:
                client = ipaddress.ip_address(values[0].strip())
                if isinstance(client, ipaddress.IPv6Address) and client.ipv4_mapped:
                    client = client.ipv4_mapped
                return str(client)
            except ValueError:
                pass
    return str(address)
