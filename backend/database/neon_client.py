"""
Neon PostgreSQL Client & File Storage
─────────────────────────────────────
Replaces Supabase (PostgREST + Supabase Storage) with direct PostgreSQL
connections to Neon Serverless Postgres (`pgvector` + `stored_files` BYTEA).

Key serverless resilience features:
- Resolves DATABASE_URL (and Vercel Marketplace aliases POSTGRES_URL /
  DATABASE_URL_POOLED / NEON_DATABASE_URL).
- Automatic retry with short backoff on transient connection/SSL errors so
  a cold-suspended Neon instance waking up after days/weeks idle never
  causes a 500 on the first visitor request.
- Fluent query-builder API compatible with all repository callers and unit
  tests, compiling every operation into parameterized PostgreSQL queries.
"""
from __future__ import annotations

import logging
import os
import re
import time
from dataclasses import dataclass
from datetime import date, datetime, time as dt_time
from decimal import Decimal
from typing import Any
from urllib.parse import urlparse
from uuid import UUID

import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from core.config import get_settings

logger = logging.getLogger(__name__)

_IDENT_RE = re.compile(r"^[a-zA-Z_][a-zA-Z0-9_]*$")
_REL_RE = re.compile(r"^([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^)]+)\)$")

_JSONB_COLS = {
    "work_experience",
    "projects",
    "education",
    "confidence_flags",
    "match_breakdown",
    "recruiter_eval",
    "result",
    "meta",
    "detail",
}

_VECTOR_COLS = {"resume_embedding", "embedding"}

_UPDATED_AT_TABLES = {"users", "user_jobs", "resume_parse_jobs", "stored_files"}

# Allowed embedded foreign-key joins used in .select("..., jobs(...)")
_RELATION_JOINS: dict[tuple[str, str], tuple[str, str, str]] = {
    ("user_jobs", "jobs"): ("jobs", "job_id", "id"),
    ("user_jobs", "users"): ("users", "user_id", "id"),
}


def _validate_ident(name: str) -> str:
    clean = name.strip()
    if not _IDENT_RE.match(clean):
        raise ValueError(f"Invalid SQL identifier: {name!r}")
    return clean


def get_database_url() -> str:
    """
    Resolve the Neon PostgreSQL connection string from Settings or standard
    Vercel Marketplace Neon environment variables.
    """
    settings = get_settings()
    candidates = [
        settings.database_url,
        os.getenv("DATABASE_URL_POOLED", ""),
        os.getenv("POSTGRES_URL", ""),
        os.getenv("NEON_DATABASE_URL", ""),
        os.getenv("POSTGRES_PRISMA_URL", ""),
    ]
    raw = next((c.strip() for c in candidates if c and c.strip()), "")
    if not raw:
        raise ValueError(
            "DATABASE_URL must be set to your Neon PostgreSQL connection string."
        )
    if raw.startswith("postgresql+asyncpg://"):
        raw = "postgresql://" + raw[len("postgresql+asyncpg://"):]
    elif raw.startswith("postgresql+psycopg://"):
        raw = "postgresql://" + raw[len("postgresql+psycopg://"):]

    parsed = urlparse(raw)
    if parsed.scheme not in ("postgres", "postgresql"):
        raise ValueError(
            f"DATABASE_URL looks invalid (scheme={parsed.scheme!r}); expected postgresql://..."
        )
    if parsed.hostname and "neon.tech" in parsed.hostname and "sslmode=" not in raw:
        sep = "&" if "?" in raw else "?"
        raw = f"{raw}{sep}sslmode=require"
    return raw


def _serialize_value(col: str, val: Any) -> Any:
    if val is None:
        return None
    if col in _VECTOR_COLS and isinstance(val, (list, tuple)):
        return "[" + ",".join(str(float(x)) for x in val) + "]"
    if col in _JSONB_COLS or isinstance(val, dict):
        return Jsonb(val)
    if isinstance(val, list) and any(isinstance(x, dict) for x in val):
        return Jsonb(val)
    return val


def _normalize_scalar(val: Any) -> Any:
    if isinstance(val, UUID):
        return str(val)
    if isinstance(val, (datetime, date, dt_time)):
        return val.isoformat()
    if isinstance(val, Decimal):
        return float(val)
    if isinstance(val, memoryview):
        return bytes(val)
    return val


def _normalize_row(row: dict[str, Any]) -> dict[str, Any]:
    return {k: _normalize_scalar(v) for k, v in row.items()}


def _split_top_level_select(fields: str) -> list[str]:
    """Split 'a, b, jobs(id, title), c' on top-level commas only."""
    parts: list[str] = []
    buf: list[str] = []
    depth = 0
    for ch in fields:
        if ch == "(":
            depth += 1
            buf.append(ch)
        elif ch == ")":
            depth = max(0, depth - 1)
            buf.append(ch)
        elif ch == "," and depth == 0:
            item = "".join(buf).strip()
            if item:
                parts.append(item)
            buf = []
        else:
            buf.append(ch)
    tail = "".join(buf).strip()
    if tail:
        parts.append(tail)
    return parts


@dataclass
class QueryResponse:
    data: Any
    count: int | None = None


def _run_with_retry(fn):
    """
    Execute a DB operation with retries for Neon cold-wake / transient SSL drops.
    """
    delays = (0.4, 1.2)
    last_exc: Exception | None = None
    for attempt in range(len(delays) + 1):
        try:
            conninfo = get_database_url()
            with psycopg.connect(conninfo, row_factory=dict_row, connect_timeout=15) as conn:
                return fn(conn)
        except (psycopg.OperationalError, psycopg.InterfaceError) as exc:
            last_exc = exc
            if attempt < len(delays):
                logger.warning(
                    f"Neon connection retry {attempt + 1}/{len(delays)} after transient error: {exc}"
                )
                time.sleep(delays[attempt])
            else:
                raise
    raise last_exc  # pragma: no cover


class _NotProxy:
    def __init__(self, query: "_TableQuery"):
        self._query = query

    def is_(self, col: str, val: Any) -> "_TableQuery":
        col_id = _validate_ident(col)
        if val is None or (isinstance(val, str) and val.lower() == "null"):
            self._query._filters.append(("is_not_null", col_id, None))
        else:
            self._query._filters.append(("neq", col_id, val))
        return self._query


class _TableQuery:
    def __init__(self, table_name: str):
        self._table = _validate_ident(table_name)
        self._op = "select"
        self._select_fields = "*"
        self._count_mode: str | None = None
        self._filters: list[tuple[str, str, Any]] = []
        self._orders: list[tuple[str, bool]] = []
        self._limit_val: int | None = None
        self._offset_val: int | None = None
        self._single = False
        self._payload: Any = None
        self._on_conflict: str | None = None
        self._ignore_duplicates = False
        self.not_ = _NotProxy(self)

    def select(self, fields: str = "*", count: str | None = None) -> "_TableQuery":
        self._op = "select"
        self._select_fields = fields or "*"
        self._count_mode = count
        return self

    def insert(self, payload: dict[str, Any] | list[dict[str, Any]]) -> "_TableQuery":
        self._op = "insert"
        self._payload = payload
        return self

    def update(self, payload: dict[str, Any]) -> "_TableQuery":
        self._op = "update"
        self._payload = payload
        return self

    def upsert(
        self,
        payload: dict[str, Any] | list[dict[str, Any]],
        on_conflict: str = "id",
        ignore_duplicates: bool = False,
    ) -> "_TableQuery":
        self._op = "upsert"
        self._payload = payload
        self._on_conflict = on_conflict
        self._ignore_duplicates = ignore_duplicates
        return self

    def delete(self) -> "_TableQuery":
        self._op = "delete"
        return self

    def eq(self, col: str, val: Any) -> "_TableQuery":
        self._filters.append(("eq", _validate_ident(col), val))
        return self

    def neq(self, col: str, val: Any) -> "_TableQuery":
        self._filters.append(("neq", _validate_ident(col), val))
        return self

    def in_(self, col: str, vals: list[Any] | tuple[Any, ...]) -> "_TableQuery":
        self._filters.append(("in", _validate_ident(col), list(vals or [])))
        return self

    def is_(self, col: str, val: Any) -> "_TableQuery":
        col_id = _validate_ident(col)
        if val is None or (isinstance(val, str) and val.lower() == "null"):
            self._filters.append(("is_null", col_id, None))
        else:
            self._filters.append(("eq", col_id, val))
        return self

    def gte(self, col: str, val: Any) -> "_TableQuery":
        self._filters.append(("gte", _validate_ident(col), val))
        return self

    def lt(self, col: str, val: Any) -> "_TableQuery":
        self._filters.append(("lt", _validate_ident(col), val))
        return self

    def ilike(self, col: str, pattern: str) -> "_TableQuery":
        self._filters.append(("ilike", _validate_ident(col), pattern))
        return self

    def order(self, col: str, desc: bool = False) -> "_TableQuery":
        self._orders.append((_validate_ident(col), desc))
        return self

    def limit(self, n: int) -> "_TableQuery":
        self._limit_val = max(0, int(n))
        return self

    def range(self, start: int, end: int) -> "_TableQuery":
        start_i = max(0, int(start))
        end_i = max(start_i, int(end))
        self._offset_val = start_i
        self._limit_val = end_i - start_i + 1
        return self

    def single(self) -> "_TableQuery":
        self._single = True
        self._limit_val = 1
        return self

    def _build_where(self, alias: str | None = None) -> tuple[sql.Composable, list[Any], bool]:
        """Returns (where_sql, params, empty_short_circuit)."""
        if not self._filters:
            return sql.SQL(""), [], False

        clauses: list[sql.Composable] = []
        params: list[Any] = []
        for op, col, val in self._filters:
            col_ref = (
                sql.SQL("{}.{}").format(sql.Identifier(alias), sql.Identifier(col))
                if alias
                else sql.Identifier(col)
            )
            if op == "eq":
                clauses.append(sql.SQL("{} = %s").format(col_ref))
                params.append(val)
            elif op == "neq":
                clauses.append(sql.SQL("{} IS DISTINCT FROM %s").format(col_ref))
                params.append(val)
            elif op == "gte":
                clauses.append(sql.SQL("{} >= %s").format(col_ref))
                params.append(val)
            elif op == "lt":
                clauses.append(sql.SQL("{} < %s").format(col_ref))
                params.append(val)
            elif op == "ilike":
                clauses.append(sql.SQL("{} ILIKE %s").format(col_ref))
                params.append(val)
            elif op == "is_null":
                clauses.append(sql.SQL("{} IS NULL").format(col_ref))
            elif op == "is_not_null":
                clauses.append(sql.SQL("{} IS NOT NULL").format(col_ref))
            elif op == "in":
                if not val:
                    return sql.SQL(""), [], True
                clauses.append(sql.SQL("{} = ANY(%s)").format(col_ref))
                params.append(list(val))

        where_sql = sql.SQL(" WHERE ") + sql.SQL(" AND ").join(clauses)
        return where_sql, params, False

    def execute(self) -> QueryResponse:
        if self._op == "select":
            return _run_with_retry(self._exec_select)
        if self._op == "insert":
            return _run_with_retry(self._exec_insert)
        if self._op == "update":
            return _run_with_retry(self._exec_update)
        if self._op == "upsert":
            return _run_with_retry(self._exec_upsert)
        if self._op == "delete":
            return _run_with_retry(self._exec_delete)
        raise ValueError(f"Unsupported query operation: {self._op}")

    def _exec_select(self, conn: psycopg.Connection) -> QueryResponse:
        base_alias = "_t"
        where_sql, params, empty = self._build_where(alias=base_alias)
        if empty:
            return QueryResponse(data=None if self._single else [], count=0 if self._count_mode else None)

        tokens = _split_top_level_select(self._select_fields)
        select_exprs: list[sql.Composable] = []
        relations: list[tuple[str, list[str]]] = []
        joins: list[sql.Composable] = []

        for tok in tokens:
            m = _REL_RE.match(tok)
            if m:
                rel_name = _validate_ident(m.group(1))
                rel_cols = [_validate_ident(c) for c in m.group(2).split(",") if c.strip()]
                key = (self._table, rel_name)
                if key not in _RELATION_JOINS:
                    raise ValueError(f"Unsupported relation join {key!r}")
                target_table, fk_col, target_pk = _RELATION_JOINS[key]
                rel_alias = f"_rel_{rel_name}"
                joins.append(
                    sql.SQL(" LEFT JOIN {} {} ON {}.{} = {}.{}").format(
                        sql.Identifier(target_table),
                        sql.Identifier(rel_alias),
                        sql.Identifier(rel_alias),
                        sql.Identifier(target_pk),
                        sql.Identifier(base_alias),
                        sql.Identifier(fk_col),
                    )
                )
                relations.append((rel_name, rel_cols))
                for rc in rel_cols:
                    select_exprs.append(
                        sql.SQL("{}.{} AS {}").format(
                            sql.Identifier(rel_alias),
                            sql.Identifier(rc),
                            sql.Identifier(f"__rel_{rel_name}__{rc}"),
                        )
                    )
            elif tok == "*":
                select_exprs.append(sql.SQL("{}.*").format(sql.Identifier(base_alias)))
            else:
                col_id = _validate_ident(tok)
                select_exprs.append(
                    sql.SQL("{}.{}").format(sql.Identifier(base_alias), sql.Identifier(col_id))
                )

        if not select_exprs:
            select_exprs = [sql.SQL("{}.*").format(sql.Identifier(base_alias))]

        query_parts: list[sql.Composable] = [
            sql.SQL("SELECT "),
            sql.SQL(", ").join(select_exprs),
            sql.SQL(" FROM {} {}").format(sql.Identifier(self._table), sql.Identifier(base_alias)),
            *joins,
            where_sql,
        ]

        if self._orders:
            order_exprs = [
                sql.SQL("{}.{} {}").format(
                    sql.Identifier(base_alias),
                    sql.Identifier(col),
                    sql.SQL("DESC" if desc else "ASC"),
                )
                for col, desc in self._orders
            ]
            query_parts.append(sql.SQL(" ORDER BY ") + sql.SQL(", ").join(order_exprs))

        exec_params = list(params)
        if self._limit_val is not None:
            query_parts.append(sql.SQL(" LIMIT %s"))
            exec_params.append(self._limit_val)
        if self._offset_val is not None:
            query_parts.append(sql.SQL(" OFFSET %s"))
            exec_params.append(self._offset_val)

        total_count: int | None = None
        with conn.cursor() as cur:
            if self._count_mode == "exact":
                count_query = sql.SQL("SELECT count(*) AS c FROM {} {}").format(
                    sql.Identifier(self._table), sql.Identifier(base_alias)
                ) + where_sql
                cur.execute(count_query, params)
                row_c = cur.fetchone()
                total_count = int(row_c["c"]) if row_c else 0

            cur.execute(sql.SQL("").join(query_parts), exec_params)
            raw_rows = cur.fetchall()

        rows: list[dict[str, Any]] = []
        for raw in raw_rows:
            row = _normalize_row(dict(raw))
            for rel_name, rel_cols in relations:
                rel_obj: dict[str, Any] = {}
                has_val = False
                for rc in rel_cols:
                    alias_key = f"__rel_{rel_name}__{rc}"
                    val = row.pop(alias_key, None)
                    rel_obj[rc] = val
                    if val is not None:
                        has_val = True
                row[rel_name] = rel_obj if has_val else None
            rows.append(row)

        if self._single:
            return QueryResponse(data=rows[0] if rows else None, count=total_count)
        return QueryResponse(data=rows, count=total_count)

    def _exec_insert(self, conn: psycopg.Connection) -> QueryResponse:
        rows_in = self._payload if isinstance(self._payload, list) else [self._payload]
        if not rows_in:
            return QueryResponse(data=[])

        cols = [_validate_ident(c) for c in rows_in[0].keys()]
        col_ids = [sql.Identifier(c) for c in cols]
        placeholders = sql.SQL(", ").join(sql.Placeholder() for _ in cols)

        query = sql.SQL("INSERT INTO {} ({}) VALUES ({}) RETURNING *").format(
            sql.Identifier(self._table),
            sql.SQL(", ").join(col_ids),
            placeholders,
        )
        out: list[dict[str, Any]] = []
        with conn.cursor() as cur:
            for r in rows_in:
                vals = [_serialize_value(c, r.get(c)) for c in cols]
                cur.execute(query, vals)
                fetched = cur.fetchone()
                if fetched:
                    out.append(_normalize_row(dict(fetched)))
        conn.commit()
        return QueryResponse(data=out)

    def _exec_update(self, conn: psycopg.Connection) -> QueryResponse:
        payload: dict[str, Any] = dict(self._payload or {})
        if not payload:
            return QueryResponse(data=[])
        where_sql, params, empty = self._build_where(alias=None)
        if empty:
            return QueryResponse(data=[])

        set_parts: list[sql.Composable] = []
        set_params: list[Any] = []
        for k, v in payload.items():
            col = _validate_ident(k)
            set_parts.append(sql.SQL("{} = %s").format(sql.Identifier(col)))
            set_params.append(_serialize_value(col, v))

        query = (
            sql.SQL("UPDATE {} SET ").format(sql.Identifier(self._table))
            + sql.SQL(", ").join(set_parts)
            + where_sql
            + sql.SQL(" RETURNING *")
        )
        with conn.cursor() as cur:
            cur.execute(query, [*set_params, *params])
            rows = [_normalize_row(dict(r)) for r in cur.fetchall()]
        conn.commit()
        return QueryResponse(data=rows)

    def _exec_upsert(self, conn: psycopg.Connection) -> QueryResponse:
        rows_in = self._payload if isinstance(self._payload, list) else [self._payload]
        if not rows_in:
            return QueryResponse(data=[])

        # Preserve insertion order of union of keys across batch
        seen_cols: dict[str, None] = {}
        for r in rows_in:
            for k in r.keys():
                seen_cols[_validate_ident(k)] = None
        cols = list(seen_cols.keys())
        col_ids = [sql.Identifier(c) for c in cols]

        conflict_cols = [_validate_ident(c) for c in (self._on_conflict or "id").split(",") if c.strip()]
        conflict_ids = [sql.Identifier(c) for c in conflict_cols]

        if self._ignore_duplicates:
            conflict_action = sql.SQL("DO NOTHING")
        else:
            update_cols = [c for c in cols if c not in conflict_cols]
            if not update_cols:
                conflict_action = sql.SQL("DO NOTHING")
            else:
                assignments = [
                    sql.SQL("{} = EXCLUDED.{}").format(sql.Identifier(c), sql.Identifier(c))
                    for c in update_cols
                ]
                if self._table in _UPDATED_AT_TABLES and "updated_at" not in update_cols:
                    assignments.append(sql.SQL("updated_at = NOW()"))
                conflict_action = sql.SQL("DO UPDATE SET ") + sql.SQL(", ").join(assignments)

        placeholders = sql.SQL(", ").join(sql.Placeholder() for _ in cols)
        query = sql.SQL(
            "INSERT INTO {} ({}) VALUES ({}) ON CONFLICT ({}) {} RETURNING *"
        ).format(
            sql.Identifier(self._table),
            sql.SQL(", ").join(col_ids),
            placeholders,
            sql.SQL(", ").join(conflict_ids),
            conflict_action,
        )

        out: list[dict[str, Any]] = []
        with conn.cursor() as cur:
            for r in rows_in:
                vals = [_serialize_value(c, r.get(c)) for c in cols]
                cur.execute(query, vals)
                fetched = cur.fetchone()
                if fetched:
                    out.append(_normalize_row(dict(fetched)))
        conn.commit()
        return QueryResponse(data=out)

    def _exec_delete(self, conn: psycopg.Connection) -> QueryResponse:
        where_sql, params, empty = self._build_where(alias=None)
        if empty:
            return QueryResponse(data=[])
        query = (
            sql.SQL("DELETE FROM {}").format(sql.Identifier(self._table))
            + where_sql
            + sql.SQL(" RETURNING *")
        )
        with conn.cursor() as cur:
            cur.execute(query, params)
            rows = [_normalize_row(dict(r)) for r in cur.fetchall()]
        conn.commit()
        return QueryResponse(data=rows)


class _RpcQuery:
    def __init__(self, fn_name: str, params: dict[str, Any]):
        self._fn = _validate_ident(fn_name)
        self._params = params or {}

    def execute(self) -> QueryResponse:
        if self._fn == "match_jobs":
            return _run_with_retry(self._exec_match_jobs)
        raise ValueError(f"Unsupported RPC function: {self._fn}")

    def _exec_match_jobs(self, conn: psycopg.Connection) -> QueryResponse:
        emb = _serialize_value("embedding", self._params.get("query_embedding"))
        match_count = int(self._params.get("match_count", 10))
        min_score = float(self._params.get("min_score", 0.3))
        exclude_ids = list(self._params.get("exclude_job_ids") or [])
        with conn.cursor() as cur:
            cur.execute(
                "SELECT * FROM match_jobs(%s::vector(768), %s, %s, %s::text[])",
                (emb, match_count, min_score, exclude_ids),
            )
            rows = [_normalize_row(dict(r)) for r in cur.fetchall()]
        return QueryResponse(data=rows)


class NeonClient:
    """Direct Neon Serverless PostgreSQL client."""

    def table(self, name: str) -> _TableQuery:
        return _TableQuery(name)

    def rpc(self, fn_name: str, params: dict[str, Any] | None = None) -> _RpcQuery:
        return _RpcQuery(fn_name, params or {})

    def ping(self) -> bool:
        def _ping(conn: psycopg.Connection) -> bool:
            with conn.cursor() as cur:
                cur.execute("SELECT 1")
                cur.fetchone()
            return True

        return _run_with_retry(_ping)


_client: NeonClient | None = None


def get_db() -> NeonClient:
    """Returns the shared NeonClient singleton."""
    global _client
    if _client is None:
        get_database_url()  # validate eagerly
        _client = NeonClient()
    return _client


# ── Neon BYTEA File Storage Helpers ───────────────────────────────────────────

def save_stored_file(bucket: str, path: str, data: bytes, content_type: str) -> str:
    """Upsert binary file bytes into Neon `stored_files` table."""
    def _save(conn: psycopg.Connection) -> str:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO stored_files (bucket, path, content_type, data, size_bytes)
                VALUES (%s, %s, %s, %s, %s)
                ON CONFLICT (bucket, path) DO UPDATE SET
                  content_type = EXCLUDED.content_type,
                  data = EXCLUDED.data,
                  size_bytes = EXCLUDED.size_bytes,
                  updated_at = NOW()
                """,
                (bucket, path, content_type, data, len(data)),
            )
        conn.commit()
        return path

    return _run_with_retry(_save)


def get_stored_file(bucket: str, path: str) -> tuple[bytes, str] | None:
    """Read `(bytes, content_type)` from Neon `stored_files`, or None if missing."""
    def _get(conn: psycopg.Connection) -> tuple[bytes, str] | None:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT data, content_type FROM stored_files WHERE bucket = %s AND path = %s LIMIT 1",
                (bucket, path),
            )
            row = cur.fetchone()
            if not row:
                return None
            raw = bytes(row["data"]) if isinstance(row["data"], memoryview) else row["data"]
            return raw, row["content_type"]

    return _run_with_retry(_get)


def delete_stored_file(bucket: str, path: str) -> None:
    def _del(conn: psycopg.Connection) -> None:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM stored_files WHERE bucket = %s AND path = %s", (bucket, path))
        conn.commit()

    _run_with_retry(_del)


def delete_stored_prefix(bucket: str, prefix: str) -> None:
    def _del(conn: psycopg.Connection) -> None:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM stored_files WHERE bucket = %s AND path LIKE %s", (bucket, f"{prefix}%"))
        conn.commit()

    _run_with_retry(_del)


if __name__ == "__main__":
    import sys
    from dotenv import load_dotenv

    load_dotenv()
    try:
        db = get_db()
        resp = db.table("users").select("id", count="exact").execute()
        print("✅ Connected to Neon PostgreSQL successfully!")
        print(f"   Users in database: {resp.count}")
    except Exception as e:
        print(f"❌ Neon connection failed: {e}")
        sys.exit(1)
